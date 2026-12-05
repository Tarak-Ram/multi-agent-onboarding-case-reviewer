# Multi-Agent Onboarding Case Reviewer

A full-stack TypeScript application where specialised AI agents review a **synthetic** banking onboarding case and produce one recommendation: **Approve**, **Reject** or **Refer for manual review**. A supervisor coordinates the agents and saves every step. A separate Action Executor applies the decision only when the autonomy policy or a human allows it.

> All data in this project is synthetic. No real customer or banking information is used.

---

## Quick demo

| Seed case | What it shows | Expected result |
| --- | --- | --- |
| Asha Verma | Clean individual case | APPROVE (auto-executed in *Review only on exception* mode) |
| Kiran Rao | Address proof missing, postcode mismatch | REFER |
| Nimbus Traders Pvt Ltd | Director on sanctions list | REJECT with early stop; other agents `SKIPPED` |
| Ravi Menon | Identity agent fails on first attempt | Retry succeeds, APPROVE; trace shows both attempts |

---

## Setup

**Requirements:** Node.js 22 (22.9 or later), npm 10+

```bash
git clone <repo-url>
cd multi-agent-onboarding-case-reviewer
npm install
cp .env.example .env
npm run seed      # creates data/app.db with 4 synthetic cases
npm run dev       # API on http://localhost:4000, web on http://localhost:5173
npm test          # unit, orchestrator and API tests
```

**Environment variables (`.env.example`)**

```env
PORT=4000
DB_PATH=./data/app.db
LLM_PROVIDER=mock        # mock | openai
OPENAI_API_KEY=          # only needed when LLM_PROVIDER=openai
WEB_ORIGIN=http://localhost:5173
```

---

## Architecture

```text
React UI (Vite + TS)
      |  HTTP / JSON
Express API (Node + TS)  --- validates every request with Zod
      |
Supervisor (orchestrator)
  |-- Risk Indicator agent        \
  |-- Document Completeness agent  >  each run through runAgent:
  |-- Identity Consistency agent  /   timeout, 1 retry, output validation
  |-- Recommendation agent
  |-- Autonomy gate  -->  Action Executor  (only code that changes case status)
      |
SQLite: cases, review_runs, run_steps, case_actions
```

**Packages**

| Package | Purpose |
| --- | --- |
| `packages/shared` | Zod schemas and inferred types: case, agent contracts, API envelopes |
| `server` | Express API, supervisor, agents, Action Executor, SQLite repositories |
| `web` | React UI: case list, case detail, agent manifest, trace, decision and human panel |

**Key design decisions**

1. **Rules decide, the LLM explains.** The decision comes from deterministic rules. The LLM (mocked by default) only writes the explanation text. This keeps results testable and auditable.
2. **Custom TypeScript supervisor** instead of a framework, for full control of state, retries and termination.
3. **Shared Zod contracts.** The same schemas validate API input and every agent output.
4. **Safe by default.** Any agent failure or invalid output forces REFER. A failure can never become an approval.
5. **Recommendation is separate from action.** Agents only recommend. The Action Executor is the only code that changes a case's status.

---

## Agent responsibilities

Each agent has one goal, reads only the fields it needs, and returns a typed, validated output. The manifest below is also shown in the UI.

| Agent | Goal | Input | Output | Role in workflow |
| --- | --- | --- | --- | --- |
| Risk Indicator | Score basic risk signals | `riskIndicators`, `employment` | `AgentFinding` | Runs first; a sanctions hit is `CRITICAL` and stops the run early |
| Document Completeness | Check required documents are present and not expired | `documents`, `customerType` | `AgentFinding` | Flags missing or expired documents |
| Identity Consistency | Check name, date of birth, age and postcode match across profile and documents | `profile`, `identity`, `address`, `documents` | `AgentFinding` | Flags identity mismatches |
| Recommendation | Combine findings into one decision with reasons | All findings + errors | `Recommendation` | Produces APPROVE / REJECT / REFER, confidence, reasons |

**Decision rules**

1. Any `CRITICAL` check → **REJECT**
2. Any agent error, any `FAIL` finding, or total risk score ≥ 60 → **REFER**
3. Otherwise → **APPROVE**, with confidence = 1 − score / 100

A recommendation is an **exception** when it is not APPROVE or its confidence is below 0.8.

---

## Workflow and orchestration approach

1. `POST /api/runs` creates a run with status `RUNNING`.
2. The supervisor runs the agents in a fixed order: Risk → Document → Identity.
3. Each agent call goes through `runAgent`: a 5-second timeout, up to 2 attempts, and Zod validation of the output. Every attempt is saved to `run_steps`.
4. If a `CRITICAL` check appears, the remaining specialist agents are marked `SKIPPED`.
5. The Recommendation agent produces the recommendation.
6. The autonomy gate decides the next step:
   - **Human approval required:** the run waits as `AWAITING_HUMAN`.
   - **Human review only on exception:** a clean APPROVE goes to the Action Executor. Any exception waits as `AWAITING_HUMAN`.
7. A reviewer approves or overrides (a reason is required) with `POST /api/runs/:id/decision`. The Action Executor then applies the decision.

**Termination conditions:** the Recommendation step finishes, or fails twice (run `FAILED`, shown as needing manual review). Hard limits: 2 attempts per agent and a 30-second run budget.

**Run states:** `RUNNING → AWAITING_HUMAN | COMPLETED | FAILED`. A human decision moves `AWAITING_HUMAN` to `COMPLETED`, and a human override moves `FAILED` to `COMPLETED`. A run never goes back to `RUNNING`; to review a pending case again, start a new run.

**Case status (changed only by the Action Executor):** `PENDING_REVIEW → APPROVED | REJECTED | IN_MANUAL_REVIEW`

---

## API

All responses use `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/cases` | List cases |
| GET | `/api/cases/:id` | Case details |
| GET | `/api/agents` | Agent manifest (goal, input, output, role) |
| POST | `/api/runs` | Start a review: `{ caseId, mode }` |
| GET | `/api/runs/:id` | Run with recommendation and trace |
| GET | `/api/cases/:id/runs` | Run history for a case |
| POST | `/api/runs/:id/decision` | `{ action: "APPROVE" \| "OVERRIDE", decision?, reason? }`; a `FAILED` run accepts only `OVERRIDE`; a decided run returns 409 |

---

## Assumptions

- All data is synthetic. Document details are stored as structured fields, not uploaded files.
- Rules decide the outcome. The LLM only explains it, and is mocked by default so the demo is repeatable.
- The sanctions list and high-risk countries are small fixed lists in the seed data.
- One reviewer uses the tool, so there is no login.

---

## Completed functionality

> Tick each item only when it works in the final build.

- [ ] Select one of 4 seeded synthetic cases
- [ ] 4 agents with a visible manifest (goal, input, output, role)
- [ ] Supervisor with typed, validated hand-offs
- [ ] Early stop on a sanctions hit
- [ ] Timeout and retry; failure forces REFER
- [ ] Two autonomy modes
- [ ] Action Executor separate from recommendations
- [ ] Human approve and override with a reason
- [ ] Execution trace, findings, recommendation and case status in the UI
- [ ] Every run, step and action saved to SQLite
- [ ] Automated tests

---

## Known limitations

- Reviews run synchronously in the HTTP request, with no live progress updates.
- The LLM is mocked by default. The OpenAI client is a thin adapter and is not tuned.
- There is no login, no roles and no maker-checker for overrides.
- There is no document upload or OCR. Documents are structured fields.
- Cases are selected from seed data. Creating a case from the UI is not built.
- SQLite is a single file and is not meant for concurrent production load.

---

## Security considerations

- All SQL uses prepared statements. No SQL is ever built from user input or LLM output.
- Every request body and every agent output is validated with Zod. The JSON body limit is 100 KB.
- Secrets live only in `.env`. The repo ships `.env.example`, and the API key is never sent to the browser.
- `helmet` security headers are on, and CORS is limited to the web origin.
- The LLM prompt contains only check results, not the full case, so less personal data leaves the system.
- Errors return a safe code and message. Stack traces are logged on the server only.
- Agents cannot change case status. Only the Action Executor can, after the policy or a human allows it.

---

## How the solution would be productionised

| Area | Now | Production |
| --- | --- | --- |
| Database | SQLite | PostgreSQL with migrations; append-only audit table |
| Execution | Synchronous request | Job queue (BullMQ + Redis), Server-Sent Events for progress, idempotent run IDs |
| Agents | Sequential | Parallel after the risk gate, plus a per-agent circuit breaker |
| LLM | Mock | Provider with structured output, prompt versioning, and an evaluation set before each change |
| Access | None | SSO, reviewer and supervisor roles, maker-checker for overrides |
| Data | Synthetic | PII encryption at rest, masking in logs, a retention policy |
| Integrations | Fixed lists | Real KYC, OCR and sanctions-screening providers behind the agent interfaces |
| Operations | `npm run dev` | Docker, CI (lint, typecheck, test), OpenTelemetry traces per agent step, alerts on REFER rate and failures |

---

## How autonomy could be increased safely over time

Autonomy grows one level at a time. Each level unlocks only after the previous one proves it agrees with human reviewers.

| Level | System may do alone | Still needs a human | Gate to unlock (example) |
| --- | --- | --- | --- |
| 0 – Recommend only | Recommend | Every decision | Built (*Human approval required*) |
| 1 – Approve clean cases | Execute APPROVE when all agents pass and confidence ≥ 0.8 | All REJECT and REFER | Built (*Review only on exception*) |
| 2 – Route referrals | Also move REFER cases into the manual-review queue | All REJECT; 5% random audit of auto-approvals | e.g. ≥ 95% agreement with reviewers over 500 cases |
| 3 – Reject on hard evidence | Also execute REJECT on a confirmed sanctions match | Overrides, appeals, audits | Confirmed match from a real screening provider + compliance sign-off |

The policy is one typed config object, so raising the level is a reviewed config change, not a code change:

```ts
export const autonomyPolicy = {
  level: 1,
  autoExecute: { APPROVE: { minConfidence: 0.8 }, REFER: false, REJECT: false },
  auditSampleRate: 0
} satisfies AutonomyPolicy;
```

Safety rails at every level: any agent failure forces REFER, a human can always override, and every executed action is logged with its actor and the policy level that allowed it.

---

## Tests

```bash
npm test
```

| Test | Proves |
| --- | --- |
| Sanctions case → REJECT; other agents `SKIPPED` | Early termination |
| Missing address proof → REFER with that reason | Findings drive the decision |
| Agent fails once → 2 attempts in the trace, APPROVE | Retry |
| Agent fails twice → REFER | A failure never becomes an approval |
| Invalid agent output → treated as failure | Typed contracts are enforced |
| Clean case: auto-executed in exception mode, waits in approval mode | Both autonomy modes and action gating |
| Decision on a completed run → 409 | State rules over HTTP |

---

## AI tools used and personal decisions

**AI tools used:** <!-- fill in, e.g. Claude Code / GitHub Copilot --> — see `docs/planning/ai-usage.md` for details.

**Decisions I made myself**
<!-- Write these in your own words after the session. Examples: -->
- <!-- Rules decide the outcome; the LLM only explains it -->
- <!-- Custom supervisor instead of a framework -->
- <!-- Any agent failure forces REFER -->
- <!-- The Action Executor is separate from agent recommendations -->

---

## Project docs

- `docs/planning/engineering-plan.md`: build plan and 60-minute timeline
- `docs/planning/prd.md`: product requirements
- `docs/planning/technical-design.md`: technical design
- `docs/planning/ai-usage.md`: AI tools and decisions
