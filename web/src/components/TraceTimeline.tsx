import type { RunStep } from "@onboarding/shared";

export function TraceTimeline({ steps }: { steps: RunStep[] }) {
  return (
    <>
      <h2>Execution trace</h2>
      <ol>
        {steps.map(({ seq, agent, attempt, status, durationMs, error }) => (
          <li key={seq} className={status === "FAILED" ? "error" : undefined}>
            {agent}
            {attempt > 0 && `, attempt ${attempt}`}: {status}
            {durationMs !== undefined && ` (${durationMs} ms)`}
            {error && <div>{error}</div>}
          </li>
        ))}
      </ol>
    </>
  );
}
