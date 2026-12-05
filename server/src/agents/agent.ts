import type { AgentManifest } from "@onboarding/shared";
import type { z } from "zod";
import type { LlmClient } from "../llm/LlmClient";

export const AGENT_TIMEOUT_MS = 5000;

export interface AgentContext {
  runId: string;
  attempt: number;
  llm: LlmClient;
  now: () => Date; // injected so expiry and age checks are testable
}

export interface Agent<I, O> {
  manifest: AgentManifest;
  timeoutMs: number;
  inputSchema: z.ZodType<I>; // parsing a case with this drops every field the agent may not read
  outputSchema: z.ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}
