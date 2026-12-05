import type { CaseSummary } from "@onboarding/shared";

interface Props {
  cases: CaseSummary[];
  selectedId: string | undefined;
  onSelect: (caseId: string) => void;
}

export function CaseList({ cases, selectedId, onSelect }: Props) {
  return (
    <nav aria-label="Cases">
      <h2>Cases</h2>
      <ul className="cases">
        {cases.map(({ id, displayName, customerType, status }) => (
          <li key={id}>
            <button type="button" aria-current={id === selectedId} onClick={() => onSelect(id)}>
              <strong>{displayName}</strong>
              <br />
              {customerType} · {status}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
