import type { z } from "zod";
import { ValidationError } from "../errors";

/** Every request body passes through here before any code uses it. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new ValidationError(
    parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
  );
}
