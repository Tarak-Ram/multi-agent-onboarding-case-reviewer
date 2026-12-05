import {
  Mode,
  type AgentManifest as Manifest,
  type CaseDetail as CaseData,
  type CaseSummary,
  type DecisionRequest,
  type Run
} from "@onboarding/shared";
import { useEffect, useState } from "react";
import { api } from "./api";
import { AgentFindings } from "./components/AgentFindings";
import { AgentManifest } from "./components/AgentManifest";
import { CaseDetail } from "./components/CaseDetail";
import { CaseList } from "./components/CaseList";
import { CopyJsonButton } from "./components/CopyJsonButton";
import { DecisionCard } from "./components/DecisionCard";
import { HumanReviewPanel } from "./components/HumanReviewPanel";
import { TraceTimeline } from "./components/TraceTimeline";

const MODE_LABEL: Record<Mode, string> = {
  HUMAN_APPROVAL_REQUIRED: "Human approval required",
  REVIEW_ON_EXCEPTION: "Human review only on exception"
};

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

interface Action {
  caseId: string;
  kind: "review" | "decision";
}

export function App() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [agents, setAgents] = useState<Manifest[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [detail, setDetail] = useState<{ id: string; data?: CaseData; error?: string }>();
  const [mode, setMode] = useState<Mode>("HUMAN_APPROVAL_REQUIRED");
  const [runs, setRuns] = useState<Record<string, Run>>({}); // latest run of each case, filed under its own caseId
  const [busy, setBusy] = useState<Action>();
  const [loadError, setLoadError] = useState<string>();
  const [actionError, setActionError] = useState<{ caseId: string; message: string }>();

  const showLoadError = (cause: unknown) => setLoadError(messageOf(cause));
  const loadCases = () => api.cases().then(setCases, showLoadError);
  const storeRun = (run: Run) => setRuns((current) => ({ ...current, [run.caseId]: run }));

  useEffect(() => {
    loadCases();
    api.agents().then(setAgents, showLoadError);
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    let current = true; // a late answer for a case that is no longer selected is dropped
    api.caseDetail(selectedId).then(
      (data) => {
        if (current) setDetail({ id: selectedId, data });
      },
      (cause) => {
        if (current) setDetail({ id: selectedId, error: messageOf(cause) });
      }
    );
    api.latestRun(selectedId).then(
      (saved) => {
        // A run this tab already holds is newer than a late answer, so it is kept.
        if (saved) setRuns((all) => (all[saved.caseId] ? all : { ...all, [saved.caseId]: saved }));
      },
      (cause) => {
        if (current) showLoadError(cause);
      }
    );
    return () => {
      current = false;
    };
  }, [selectedId]);

  /** One review or decision at a time. The case list is reloaded after it, whatever happened. */
  async function act(action: Action, work: () => Promise<Run>, recover?: () => Promise<Run>) {
    setBusy(action);
    setLoadError(undefined);
    setActionError(undefined);
    try {
      storeRun(await work());
    } catch (cause) {
      setActionError({ caseId: action.caseId, message: messageOf(cause) });
      await recover?.().then(storeRun, () => {});
    }
    await loadCases();
    setBusy(undefined);
  }

  const review = (caseId: string) => act({ caseId, kind: "review" }, () => api.startReview(caseId, mode));

  // A refused decision usually means the run changed elsewhere, so it is fetched again.
  const decide = (run: Run, request: DecisionRequest) =>
    act(
      { caseId: run.caseId, kind: "decision" },
      () => api.decide(run.id, request),
      () => api.run(run.id)
    );

  const selected = cases.find((c) => c.id === selectedId);
  const shown = detail && detail.id === selectedId ? detail : undefined;
  const run = selected && runs[selected.id];
  const reviewing = busy?.kind === "review" && busy.caseId === selectedId;
  const pending = selected?.status === "PENDING_REVIEW";
  const errors = new Set(
    [loadError, shown?.error, actionError && actionError.caseId === selectedId ? actionError.message : undefined].filter(
      (message) => message !== undefined
    )
  );

  return (
    <>
      <header>
        <h1>Multi-Agent Onboarding Case Reviewer</h1>
        <span className="badge">Synthetic data</span>
      </header>
      {[...errors].map((message) => (
        <p key={message} role="alert" className="error">
          {message}
        </p>
      ))}

      <main>
        <CaseList cases={cases} selectedId={selectedId} onSelect={setSelectedId} />

        <section aria-label="Case">
          {selected ? (
            <>
              <label>
                Mode{" "}
                <select value={mode} disabled={busy !== undefined} onChange={(e) => setMode(Mode.parse(e.target.value))}>
                  {Mode.options.map((option) => (
                    <option key={option} value={option}>
                      {MODE_LABEL[option]}
                    </option>
                  ))}
                </select>
              </label>{" "}
              <button type="button" disabled={busy !== undefined || !pending} onClick={() => review(selected.id)}>
                {reviewing ? "Running..." : "Run review"}
              </button>
              {!pending && <p>This case is {selected.status}, so it cannot be reviewed again.</p>}
              {!shown && <p>Loading case...</p>}
              {shown?.data && <CaseDetail data={shown.data} status={selected.status} />}
            </>
          ) : (
            <p>Select a case.</p>
          )}
          <AgentManifest agents={agents} />
        </section>

        <section aria-label="Result">
          {selected && !run && <p>{reviewing ? "Review in progress..." : "No review run for this case yet."}</p>}
          {selected && run && (
            <>
              <DecisionCard run={run} caseStatus={selected.status} />
              {pending && (run.status === "AWAITING_HUMAN" || run.status === "FAILED") && (
                <HumanReviewPanel
                  key={run.id}
                  approves={run.status === "AWAITING_HUMAN" ? run.recommendation?.decision : undefined}
                  disabled={busy !== undefined}
                  onDecide={(request) => decide(run, request)}
                />
              )}
              <AgentFindings steps={run.steps} />
              <TraceTimeline steps={run.steps} />
              <CopyJsonButton key={`${run.id}:${run.status}`} value={run} />
            </>
          )}
        </section>
      </main>
    </>
  );
}
