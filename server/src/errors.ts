import type { ApiError } from "@onboarding/shared";

export class ValidationError extends Error {
  override readonly name = "ValidationError";

  constructor(readonly details: NonNullable<ApiError["details"]>) {
    super("Request validation failed");
  }
}

export class NotFoundError extends Error {
  override readonly name = "NotFoundError";

  constructor(
    readonly code: "CASE_NOT_FOUND" | "RUN_NOT_FOUND" | "ROUTE_NOT_FOUND",
    message: string
  ) {
    super(message);
  }
}

export class ConflictError extends Error {
  override readonly name = "ConflictError";

  constructor(
    readonly code:
      | "CASE_NOT_PENDING_REVIEW"
      | "RUN_NOT_RUNNING"
      | "RUN_NOT_AWAITING_HUMAN"
      | "RUN_FAILED_NEEDS_OVERRIDE"
      | "RUN_NOT_COMPLETED"
      | "STEP_NOT_STARTED",
    message: string
  ) {
    super(message);
  }
}
