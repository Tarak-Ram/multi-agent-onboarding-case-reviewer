import type { AgentManifest as Manifest } from "@onboarding/shared";
import { Fields } from "./Fields";

export function AgentManifest({ agents }: { agents: Manifest[] }) {
  return (
    <>
      <h2>Agent manifest</h2>
      {agents.map(({ name, goal, reads, output, role }) => (
        <Fields key={name} title={name} values={{ Goal: goal, Input: reads.join(", "), Output: output, Role: role }} />
      ))}
    </>
  );
}
