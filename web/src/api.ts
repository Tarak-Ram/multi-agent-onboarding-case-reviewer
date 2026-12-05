// The only place that calls the API. Every response is checked against the shared contracts.
import {
  AgentList,
  ApiFailure,
  CaseDetail,
  CaseList,
  Run,
  RunHistory,
  type DecisionRequest,
  type Mode
} from "@onboarding/shared";

interface Parser<T> {
  parse: (value: unknown) => T;
}

/** Returns the checked `data`. Every failure becomes an Error whose message can be shown. */
async function request<T>(path: string, schema: Parser<T>, body?: unknown): Promise<T> {
  const init =
    body === undefined
      ? undefined
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(`/api${path}`, init).catch(() => {
    throw new Error("Could not reach the server. Is it running?");
  });
  const json: unknown = await response.json().catch(() => null);

  const failure = ApiFailure.safeParse(json);
  if (failure.success) {
    const { code, message, details } = failure.data.error;
    const fields = details?.map((d) => [d.path, d.message].filter(Boolean).join(": ")).join("; ");
    throw new Error(`${message}${fields ? ` (${fields})` : ""} [${code}]`);
  }
  if (!response.ok || typeof json !== "object" || json === null || !("data" in json)) {
    throw new Error(`The API did not answer (HTTP ${response.status}). Is the server running?`);
  }
  try {
    return schema.parse(json.data);
  } catch {
    throw new Error(`The API sent an unexpected response for ${path}`);
  }
}

export const api = {
  agents: () => request("/agents", AgentList),
  cases: () => request("/cases", CaseList),
  caseDetail: (caseId: string) => request(`/cases/${encodeURIComponent(caseId)}`, CaseDetail),
  run: (runId: string) => request(`/runs/${encodeURIComponent(runId)}`, Run),
  /** The newest saved run of a case, with its trace. Undefined when the case was never reviewed. */
  latestRun: async (caseId: string): Promise<Run | undefined> => {
    const [newest] = await request(`/cases/${encodeURIComponent(caseId)}/runs`, RunHistory);
    return newest && api.run(newest.id);
  },
  startReview: (caseId: string, mode: Mode) => request("/runs", Run, { caseId, mode }),
  decide: (runId: string, decision: DecisionRequest) =>
    request(`/runs/${encodeURIComponent(runId)}/decision`, Run, decision)
};
