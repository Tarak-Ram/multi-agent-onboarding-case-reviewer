import type { ApiError } from "@onboarding/shared";
import type { ErrorRequestHandler } from "express";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

/** Express and its body parser mark a client's mistake with a 4xx `status`. */
function clientError(error: unknown): [number, ApiError] | undefined {
  if (!(error instanceof Error) || !("status" in error)) return undefined;
  const { status } = error;
  if (typeof status !== "number" || status < 400 || status > 499) return undefined;
  if ("type" in error && error.type === "entity.parse.failed") {
    return [status, { code: "INVALID_JSON", message: "Request body is not valid JSON" }];
  }
  if (status === 413) return [status, { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" }];
  return [status, { code: "BAD_REQUEST", message: "Bad request" }];
}

function toResponse(error: unknown): [number, ApiError] {
  if (error instanceof ValidationError) {
    return [400, { code: "VALIDATION_ERROR", message: error.message, details: error.details }];
  }
  if (error instanceof NotFoundError) return [404, { code: error.code, message: error.message }];
  if (error instanceof ConflictError) return [409, { code: error.code, message: error.message }];
  return clientError(error) ?? [500, { code: "INTERNAL_ERROR", message: "Something went wrong" }];
}

/** The one place errors become responses. What went wrong in a 500 stays in the server log. */
export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const [status, body] = toResponse(error);
  if (status === 500) console.error(error);
  res.status(status).json({ ok: false, error: body });
};
