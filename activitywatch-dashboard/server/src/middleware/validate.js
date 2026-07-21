import { ApiError } from "./error.js";

// Validate a request part against a zod schema, replacing it with the parsed value.
export function validate(schema, part = "body") {
  return (req, _res, next) => {
    const result = schema.safeParse(req[part]);
    if (!result.success) {
      return next(
        new ApiError(400, "Validation failed", result.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })))
      );
    }
    // Query is a read-only getter in Express 5; attach parsed value separately.
    if (part === "query") req.validatedQuery = result.data;
    else req[part] = result.data;
    next();
  };
}
