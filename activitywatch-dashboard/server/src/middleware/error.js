// Central error type so route/service code can throw with a status code.
export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (_req, res) => res.status(404).json({ error: "Not found" });

// Express error handler. Must keep the 4-arg signature.
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, _req, res, _next) {
  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: error.message, details: error.details });
  }
  // Duplicate key (e.g. unique email/hostname).
  if (error?.code === 11000) {
    return res.status(409).json({ error: "Resource already exists", details: error.keyValue });
  }
  // eslint-disable-next-line no-console
  console.error(error);
  return res.status(500).json({ error: "Internal server error" });
}
