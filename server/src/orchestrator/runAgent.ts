// Owns timeout, retry, output validation and step logging, so agents stay simple functions.
import type { z } from "zod";
import type { Agent } from "../agents/agent";
import type { Repositories } from "../db/repositories";
import type { LlmClient } from "../llm/LlmClient";
import { withTimeout } from "../withTimeout";

const MAX_ATTEMPTS = 2; // one retry
const BUDGET_EXHAUSTED = "Run budget exhausted before the attempt could start";

export type AgentResult<O> = { ok: true; output: O } | { ok: false; error: string };

export interface StepContext {
  runId: string;
  deadline: number; // a performance.now() value that no attempt may run past
  steps: Repositories["steps"];
  llm: LlmClient;
  now: () => Date;
}

function validate<O>(schema: z.ZodType<O>, raw: unknown): O {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "));
  throw new Error(`Invalid output: ${issues.join("; ")}`);
}

const elapsedSince = (start: number): number => Math.round(performance.now() - start);

/** Never throws for an agent failure: the caller gets `ok: false` and decides what that means. */
export async function runAgent<I, O>(
  agent: Agent<I, O>,
  source: unknown,
  { runId, deadline, steps, llm, now }: StepContext
): Promise<AgentResult<O>> {
  const input = agent.inputSchema.parse(source); // the agent sees only what it declares
  let lastError = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // The step is saved before the agent runs, so even a crash leaves a trace.
    const stepId = steps.start(runId, agent.manifest.name, attempt, input);
    const start = performance.now();
    const timeoutMs = Math.floor(Math.min(agent.timeoutMs, deadline - start));
    if (timeoutMs <= 0) {
      steps.fail(stepId, BUDGET_EXHAUSTED, 0);
      return { ok: false, error: BUDGET_EXHAUSTED };
    }

    let output: O;
    try {
      const raw = await withTimeout(agent.run(input, { runId, attempt, llm, now }), timeoutMs);
      output = validate(agent.outputSchema, raw);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      steps.fail(stepId, lastError, elapsedSince(start));
      continue;
    }
    steps.succeed(stepId, output, elapsedSince(start));
    return { ok: true, output };
  }
  return { ok: false, error: lastError };
}
