import { User } from "../models/User.js";
import { ApiError } from "../middleware/error.js";
import { DEFAULT_IDLE_CONFIG } from "../utils/idleDefaults.js";
import * as idleConfigRepository from "../repositories/idleConfigRepository.js";

const CONFIG_TTL_MS = 30 * 1000;
const ORG_TTL_MS = 5 * 60 * 1000;

// Short-TTL caches so the sweeper and the agent heartbeats do not hit MongoDB for
// policy on every tick. Both are keyed by id and bounded by the number of orgs/users.
const configCache = new Map();
const orgCache = new Map();

const CONFIG_FIELDS = Object.keys(DEFAULT_IDLE_CONFIG);

function cacheKey(organizationId) {
  return organizationId ? String(organizationId) : "global";
}

function readCache(cache, key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache(cache, key, value, ttl) {
  cache.set(key, { value, expiresAt: Date.now() + ttl });
  return value;
}

// Merge a stored document over the shipping defaults so a partially-populated
// document (or none at all) still yields a complete, usable policy.
function materialise(doc, organizationId) {
  const merged = { organizationId: organizationId || null };
  for (const field of CONFIG_FIELDS) {
    const value = doc?.[field];
    merged[field] = value === undefined || value === null ? DEFAULT_IDLE_CONFIG[field] : value;
  }
  merged.updatedAt = doc?.updatedAt || null;
  merged.updatedBy = doc?.updatedBy || null;
  merged.isDefault = !doc;
  return merged;
}

// Resolution order: the organisation's own policy, then the global (organizationId:
// null) document, then the built-in defaults. Works today with a null organizationId
// and keeps working once real organisations exist.
export async function resolveConfig(organizationId = null) {
  const key = cacheKey(organizationId);
  const cached = readCache(configCache, key);
  if (cached) return cached;

  let doc = null;
  if (organizationId) doc = await idleConfigRepository.findByOrganization(organizationId);
  if (!doc) doc = await idleConfigRepository.findByOrganization(null);

  return writeCache(configCache, key, materialise(doc, organizationId), CONFIG_TTL_MS);
}

async function organizationForUser(userId) {
  if (!userId) return null;
  const key = String(userId);
  const cached = readCache(orgCache, key);
  if (cached !== undefined) return cached;

  const user = await User.findById(userId).select("organizationId").lean();
  return writeCache(orgCache, key, user?.organizationId || null, ORG_TTL_MS);
}

export async function resolveConfigForUser(userId) {
  return resolveConfig(await organizationForUser(userId));
}

function assertCoherent(config) {
  if (config.idleTimeoutSeconds <= config.passiveThresholdSeconds) {
    throw new ApiError(400, "idleTimeoutSeconds must be greater than passiveThresholdSeconds");
  }
}

export async function updateConfig({ organizationId = null, patch, updatedBy = null }) {
  const current = await resolveConfig(organizationId);
  const candidate = { ...current, ...patch };
  assertCoherent(candidate);

  const writable = {};
  for (const field of CONFIG_FIELDS) {
    if (patch[field] !== undefined) writable[field] = patch[field];
  }

  const saved = await idleConfigRepository.upsertForOrganization(organizationId, writable, updatedBy);
  invalidateConfigCache();
  return materialise(saved, organizationId);
}

export function invalidateConfigCache() {
  configCache.clear();
}

export function invalidateOrgCache() {
  orgCache.clear();
}

// Called at boot so the global policy document exists and admins always edit a real
// record rather than an implicit default.
export async function ensureGlobalConfig() {
  const doc = await idleConfigRepository.ensureGlobalConfig();
  invalidateConfigCache();
  return materialise(doc, null);
}
