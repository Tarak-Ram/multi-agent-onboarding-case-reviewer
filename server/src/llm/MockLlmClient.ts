import type { ExplainInput, LlmClient } from "./LlmClient";

/** Offline and deterministic: the reasons are the failed checks' own messages. */
export class MockLlmClient implements LlmClient {
  async explain({ failedChecks }: ExplainInput): Promise<string[]> {
    return failedChecks.map((c) => c.message);
  }
}
