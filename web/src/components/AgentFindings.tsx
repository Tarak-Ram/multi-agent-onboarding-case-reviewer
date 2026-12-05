import { AgentFinding, SpecialistName, type RunStep } from "@onboarding/shared";

/** A run keeps each finding as the output of the agent's successful step. */
export function AgentFindings({ steps }: { steps: RunStep[] }) {
  return (
    <>
      <h2>Agent findings</h2>
      {SpecialistName.options.map((name) => {
        const last = steps.filter((step) => step.agent === name).at(-1);
        const finding = AgentFinding.safeParse(last?.output).data;

        return (
          <div key={name}>
            <h3>{name}</h3>
            {finding ? (
              <>
                <p>
                  {finding.status} · score {finding.score} · {finding.summary}
                </p>
                <ul>
                  {finding.checks
                    .filter((check) => !check.passed)
                    .map((check) => (
                      <li key={check.code}>
                        {check.severity}: {check.message}
                      </li>
                    ))}
                </ul>
              </>
            ) : last?.status === "FAILED" ? (
              <p className="error">Could not complete: {last.error}</p>
            ) : (
              <p>{last?.status ?? "Not run"}</p>
            )}
          </div>
        );
      })}
    </>
  );
}
