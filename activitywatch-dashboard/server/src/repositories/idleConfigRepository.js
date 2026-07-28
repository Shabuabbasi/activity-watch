import { IdleConfig } from "../models/IdleConfig.js";

// organizationId is nullable today (there is no Organization collection yet); the
// null document is the global policy every device inherits.
export async function findByOrganization(organizationId = null) {
  return IdleConfig.findOne({ organizationId: organizationId || null }).lean();
}

export async function upsertForOrganization(organizationId, patch, updatedBy = null) {
  return IdleConfig.findOneAndUpdate(
    { organizationId: organizationId || null },
    { $set: { ...patch, updatedBy } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, runValidators: true }
  ).lean();
}

export async function ensureGlobalConfig() {
  return IdleConfig.findOneAndUpdate(
    { organizationId: null },
    { $setOnInsert: { organizationId: null } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();
}
