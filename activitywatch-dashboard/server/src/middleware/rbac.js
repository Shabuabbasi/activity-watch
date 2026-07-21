import { ApiError } from "./error.js";

// Route guard: require one of the given roles. Use after requireAuth.
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.auth) return next(new ApiError(401, "Authentication required"));
    if (!roles.includes(req.auth.role)) {
      return next(new ApiError(403, "You do not have access to this resource"));
    }
    next();
  };
}
