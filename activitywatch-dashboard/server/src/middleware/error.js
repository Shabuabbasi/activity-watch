// Central error type so route/service code can throw with a status code.
export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (_req, res) => res.status(404).json({ error: "Not found" });

// Express error handler. Must keep the 4-arg signature. Unused params are
// prefixed with `_` (see eslint.config.js `no-unused-vars` argsIgnorePattern).
export function errorHandler(error, _req, res, _next) {
  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: error.message, details: error.details });
  }
  // Duplicate key (e.g. unique email/hostname). Report which field(s) conflicted
  // without echoing the value that caused it (error.keyValue) back to the
  // client — that value can be another user's email, hostname, etc., and the
  // frontend never reads `details` today anyway.
  if (error?.code === 11000) {
    const fields = error.keyValue ? Object.keys(error.keyValue) : [];
    return res.status(409).json({
      error: "Resource already exists",
      details: fields.length ? { fields } : undefined,
    });
  }
  // eslint-disable-next-line no-console
  console.error(error);
  return res.status(500).json({ error: "Internal server error" });
}
