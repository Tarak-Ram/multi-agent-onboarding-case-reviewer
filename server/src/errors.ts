export class NotFoundError extends Error {
  override readonly name = "NotFoundError";

  constructor(
    readonly code: "CASE_NOT_FOUND" | "RUN_NOT_FOUND",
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
      | "RUN_NOT_COMPLETED"
      | "STEP_NOT_STARTED",
    message: string
  ) {
    super(message);
  }
}
