# Engineering Plan — Multi-Agent Onboarding Case Reviewer

## Goal and scope

The app lets a reviewer pick a synthetic banking onboarding case and run it through 4 typed agents. A supervisor coordinates them, and the app shows a final decision of **Approve**, **Reject** or **Refer for manual review**, the reasons, and a full execution trace. A separate Action Executor applies the decision only when the autonomy policy or a human allows it. The plan fits a 60-minute recorded session, so it keeps the agents rule-based plus a mocked LLM, and puts the time into typed contracts, the workflow state and the trace.

**In scope (must ship in 60 minutes)**

- 4 seeded synthetic cases: one clean, one with a missing document, one high-risk, one that shows a retry
- 3 specialist agents + 1 Recommendation agent, each with a manifest (goal, input, output, role), run by a custom TypeScript orchestrator
- Typed, validated outputs between agents (Zod schemas shared by backend and frontend)
- 2 autonomy modes: *Human approval required* and *Human review only on exception*
- Action Executor: the only code that changes case status
- Timeout, one retry, and a safe fallback (Refer) when an agent fails
- Every run, agent step and action saved to SQLite, so the trace is auditable
- React UI: case list, case details, agent manifest, Run review, trace timeline, decision panel, approve/override buttons
- At least 1 meaningful automated test, a README, `.env.example` and a seed script

**Out of scope (listed in the README under Known limitations)**

- Real LLM calls by default. An `LLM_PROVIDER=mock|openai` switch exists, but mock is the default so the demo is deterministic.
- Login and roles, file upload of real documents, OCR
- Parallel agent execution, queues, Docker deployment

## Tech stack and architecture

The app is an npm-workspaces monorepo with 3 packages. `shared` holds the Zod schemas, so the backend and the frontend use one source of truth for types.

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React 18 + Vite + TypeScript | Fast setup, no extra config |
| Backend | Node.js 20 + Express + TypeScript (`tsx` in dev) | Small and well known; easy to explain |
| Validation / contracts | Zod, in `packages/shared` | Runtime validation + inferred TS types for every agent output |
| Database | SQLite through `better-sqlite3` | No server to install; one file; synchronous and simple |
| Orchestration | Custom TypeScript supervisor | Easier to show control, retries and termination than a framework |
| LLM | `LlmClient` interface: `MockLlmClient` (default) + `OpenAiLlmClient` | Deterministic demo; real provider behind an env switch |
| Tests | Vitest + Supertest | Same runner for unit and API tests |

![System architecture: UI, API, supervisor with 4 agents, SQLite, LLM client](./images/architecture.png)

The supervisor is the only part that calls agents. The API never calls an agent directly, and the UI only reads saved runs, so every decision can be replayed from the database.

## Agents and typed contracts

The app has 4 agents. Each one has one goal, reads only the part of the case it needs, and returns a typed output, so the supervisor can treat them all the same way.

| Agent | Goal | Reads | Example checks | Can block alone? |
| --- | --- | --- | --- | --- |
| Risk Indicator | Score the basic risk signals | `riskIndicators`, `employment` | PEP flag, sanctions hit, high-risk country, cash-intensive business, income vs. expected volume | Yes: a sanctions hit is `CRITICAL` |
| Document Completeness | Are all required documents present and valid? | `documents`, `customerType` | ID proof, address proof; for a company also registration certificate; document not expired | No, raises `HIGH` |
| Identity Consistency | Do name, date of birth and address match across the profile and the documents? | `profile`, `identity`, `address`, `documents` | Name match (normalised), DOB match, address postcode match, age ≥ 18 | No, raises `HIGH` |
| Recommendation | Combine the findings into one decision and its reasons | All 3 findings | Decision rules below; the mocked LLM only writes the explanation text | Makes the final recommendation |

**Shared contract (in `packages/shared/src/contracts.ts`)**

```ts
export const Severity = z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]);

export const Check = z.object({
  code: z.string(),            // e.g. "DOC_ADDRESS_PROOF_MISSING"
  passed: z.boolean(),
  severity: Severity,
  message: z.string(),
  evidence: z.array(z.string()) // which case fields support it
});

export const AgentFinding = z.object({
  agent: z.enum(["DOCUMENT", "IDENTITY", "RISK"]),
  status: z.enum(["PASS", "WARN", "FAIL"]),
  score: z.number().min(0).max(100), // risk points from this agent
  checks: z.array(Check),
  summary: z.string()
});

export const Recommendation = z.object({
  decision: z.enum(["APPROVE", "REJECT", "REFER"]),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()).min(1),
  isException: z.boolean() // true → a human must look in mode 2
});

export interface Agent<I, O> {
  manifest: AgentManifest; // goal, reads, output, role
  timeoutMs: number;
  run(input: I, ctx: AgentContext): Promise<O>;
}
```

**Decision rules (deterministic, easy to test)**

1. Any `CRITICAL` check (for example a sanctions hit) → **REJECT**
2. Any agent `FAIL`, any agent errored, or total risk score ≥ 60 → **REFER**
3. Otherwise (all `PASS`/`WARN`, score < 60) → **APPROVE**

`isException` is true for every REJECT and REFER and for an APPROVE with confidence below 0.8.

Every agent output goes through `safeParse()` before the supervisor accepts it. Output that fails validation is treated like an agent failure. This shows that AI output is never trusted blindly.

## Orchestrator workflow

The supervisor is a small state machine. It runs the 3 specialist agents in a fixed order (Risk first, so a sanctions hit can stop early, then Document, then Identity), then the Recommendation agent, then applies the autonomy mode. Every state change and every agent attempt is written to the `run_steps` table before the next step starts.

**Run states**

`PENDING → RUNNING → (AWAITING_HUMAN | COMPLETED | FAILED)`

- `AWAITING_HUMAN` → `COMPLETED` after a reviewer approves or overrides
- A run can never go back to `RUNNING`. To review again, start a new run.

**Workflow state object (held in memory, saved after each step)**

```ts
interface WorkflowState {
  runId: string;
  caseId: string;
  mode: "HUMAN_APPROVAL_REQUIRED" | "REVIEW_ON_EXCEPTION";
  status: RunStatus;
  findings: Partial<Record<AgentName, AgentFinding>>;
  errors: { agent: AgentName; attempt: number; message: string }[];
  recommendation?: Recommendation;
  finalDecision?: Decision;
  decidedBy?: "SYSTEM" | "HUMAN";
}
```

**Autonomy modes**

| Mode | When the run stops for a human | Who sets the final decision |
| --- | --- | --- |
| Human approval required | Always, after the Recommendation agent | Reviewer clicks Approve recommendation or Override (reason required) |
| Human review only on exception | Only when `isException` is true (any REJECT/REFER, or APPROVE with confidence < 0.8) | System auto-completes clean approvals; reviewer handles exceptions |

In both modes the final decision goes through the **Action Executor**, which updates the case status and logs the action with its actor (SYSTEM or HUMAN).

**Termination conditions**

- Normal end: Recommendation agent returns valid output and the mode is applied.
- Early stop: a `CRITICAL` check (sanctions hit) skips the remaining specialist agents and goes straight to Recommendation → REJECT. The skipped agents are logged as `SKIPPED` in the trace.
- Hard limit: at most 2 attempts per agent and 30 seconds per run.

**Failure and retry**

1. Each agent call is wrapped in `withTimeout(agent.timeoutMs)` (default 5 s).
2. On a timeout, a thrown error or output that fails Zod validation, the supervisor retries once.
3. If the second attempt also fails, the agent's finding is recorded as `ERROR` and the workflow continues with the other agents.
4. Any `ERROR` forces the decision to **REFER** with the reason "Agent X could not complete", so a failed check never turns into an approval.
5. If the Recommendation agent itself fails twice, the run ends as `FAILED` and is shown as needing manual review.

To demo this, a seeded case has `simulateFailure: "IDENTITY"`, which makes the mocked identity agent throw on the first attempt. The trace then shows *attempt 1 failed → attempt 2 succeeded*.

## Data model and synthetic cases

The database has 4 tables. A case is stored once as validated JSON, each review creates a run with many steps, and every executed action is logged.

```sql
CREATE TABLE cases (
  id            TEXT PRIMARY KEY,
  customer_type TEXT NOT NULL CHECK (customer_type IN ('INDIVIDUAL','COMPANY')),
  display_name  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PENDING_REVIEW', -- APPROVED | REJECTED | IN_MANUAL_REVIEW
  payload_json  TEXT NOT NULL,   -- validated by OnboardingCase schema
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE review_runs (
  id                  TEXT PRIMARY KEY,
  case_id             TEXT NOT NULL REFERENCES cases(id),
  mode                TEXT NOT NULL,   -- HUMAN_APPROVAL_REQUIRED | REVIEW_ON_EXCEPTION
  status              TEXT NOT NULL,   -- PENDING | RUNNING | AWAITING_HUMAN | COMPLETED | FAILED
  recommendation_json TEXT,
  final_decision      TEXT,            -- APPROVE | REJECT | REFER
  decided_by          TEXT,            -- SYSTEM | HUMAN
  override_reason     TEXT,
  started_at          TEXT NOT NULL,
  finished_at         TEXT
);

CREATE TABLE run_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id      TEXT NOT NULL REFERENCES review_runs(id),
  seq         INTEGER NOT NULL,
  agent       TEXT NOT NULL,           -- DOCUMENT | IDENTITY | RISK | RECOMMENDATION | SUPERVISOR
  attempt     INTEGER NOT NULL,
  status      TEXT NOT NULL,           -- STARTED | SUCCEEDED | FAILED | SKIPPED
  input_json  TEXT,
  output_json TEXT,
  error       TEXT,
  duration_ms INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE case_actions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id      TEXT NOT NULL REFERENCES cases(id),
  run_id       TEXT NOT NULL REFERENCES review_runs(id),
  decision     TEXT NOT NULL,          -- APPROVE | REJECT | REFER
  actor        TEXT NOT NULL,          -- SYSTEM | HUMAN
  policy_level INTEGER NOT NULL,
  reason       TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
```

All queries use prepared statements (`db.prepare(...).run(params)`), never string-built SQL.

**Seed cases (`server/src/db/seed.ts`, all fake data)**

| Case | Type | What is special | Expected result |
| --- | --- | --- | --- |
| Asha Verma | Individual | All documents present, names match, low risk | APPROVE (auto-executed in exception mode) |
| Kiran Rao | Individual | Address proof missing; address postcode differs from profile | REFER |
| Nimbus Traders Pvt Ltd | Company | Director on sanctions list, high-risk country | REJECT (early stop) |
| Ravi Menon | Individual | Clean case with `simulateFailure: "IDENTITY"` | Retry succeeds → APPROVE, trace shows the retry |

## API and screens

Every response uses one envelope: `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`. Request bodies are validated with Zod middleware, and a central error handler maps errors to 400, 404, 409 or 500 without leaking stack traces.

| Method | Path | Body / result |
| --- | --- | --- |
| GET | `/api/health` | `{ status: "ok" }` |
| GET | `/api/agents` | Agent manifests (goal, input, output, role) |
| GET | `/api/cases` | List of cases (id, name, type, status) |
| GET | `/api/cases/:id` | Full case |
| POST | `/api/runs` | `{ caseId, mode }` → runs the workflow, returns the run with its trace |
| GET | `/api/runs/:id` | Run + recommendation + ordered steps |
| GET | `/api/cases/:id/runs` | Run history for a case |
| POST | `/api/runs/:id/decision` | `{ action: "APPROVE" \| "OVERRIDE", decision?, reason? }`; 409 if the run is not `AWAITING_HUMAN`; `reason` required for an override |

`POST /api/runs` runs synchronously and returns the finished trace, which keeps the 60-minute build simple. The README names Server-Sent Events as the production upgrade for live progress.

**Screens (one page, 3 panels)**

1. **Case list** (left): seeded cases with a type badge and current case status.
2. **Case detail** (centre): profile, identity, address, employment/company, documents, risk flags. A mode selector and a **Run review** button. The agent manifest is shown below.
3. **Review result** (right):
    - Decision card: APPROVE / REJECT / REFER, confidence, reasons, `decidedBy`
    - Agent findings: one card per agent with status, score and failed checks
    - Execution trace: a vertical timeline of steps with agent, attempt, status and duration; failed attempts shown in red
    - Human panel, shown only when the status is `AWAITING_HUMAN`: *Approve recommendation* or *Override* (pick a decision, reason required)
    - **Copy JSON** button for the full run, for auditors

## Repo structure

Each agent lives in its own file and depends only on the shared contracts and the `LlmClient` interface, so you can add or swap an agent without touching the others.

```text
multi-agent-onboarding-case-reviewer/
├─ package.json              # npm workspaces: shared, server, web
├─ .env.example              # PORT, DB_PATH, LLM_PROVIDER=mock, OPENAI_API_KEY=, WEB_ORIGIN
├─ README.md
├─ docs/planning/
│  ├─ engineering-plan.md     # this plan
│  ├─ prd.md                  # product requirements
│  ├─ technical-design.md     # technical design
│  ├─ ai-usage.md             # tools used + decisions you made yourself
│  └─ images/                 # architecture and sequence diagrams
├─ packages/shared/src/
│  ├─ case.ts                 # OnboardingCase schema
│  ├─ contracts.ts            # AgentFinding, Recommendation, Severity, AgentManifest
│  └─ api.ts                  # request/response envelopes
├─ server/src/
│  ├─ index.ts                # express app + listen
│  ├─ routes/ (agents.ts, cases.ts, runs.ts)
│  ├─ middleware/ (validate.ts, errorHandler.ts)
│  ├─ db/ (schema.sql, db.ts, seed.ts, repositories.ts)
│  ├─ llm/ (LlmClient.ts, MockLlmClient.ts, OpenAiLlmClient.ts)
│  ├─ agents/
│  │  ├─ riskAgent.ts
│  │  ├─ documentAgent.ts
│  │  ├─ identityAgent.ts
│  │  └─ recommendationAgent.ts
│  ├─ orchestrator/
│  │  ├─ supervisor.ts         # state machine, ordering, early stop
│  │  ├─ runAgent.ts           # timeout + retry + Zod validation
│  │  └─ autonomy.ts           # autonomy policy + mode gate
│  ├─ actions/
│  │  └─ actionExecutor.ts     # only code that changes case status
│  └─ __tests__/ (supervisor.test.ts, recommendation.test.ts, runs.api.test.ts)
└─ web/src/
   ├─ api.ts                  # typed fetch client
   ├─ App.tsx
   └─ components/ (CaseList, CaseDetail, AgentManifest, DecisionCard, AgentFindings, TraceTimeline, HumanReviewPanel)
```

## 60-minute session timeline

The session is split like the example submission: a short **Engineering Plan** recording, then the **Project Execution** recording. Commit at the end of every block, so the history tells the story. If a block runs late, cut from the UI polish, never from validation, retries, the Action Executor or the test.

| Time | Block | What you do | Commit message |
| --- | --- | --- | --- |
| 0–5 | Plan (recording 1) | Create the GitHub repo first. Explain this plan on screen: agents, contracts, modes, failure rules, Action Executor. Add `docs/planning/`. | `docs: add engineering plan` |
| 5–10 | Scaffold | npm workspaces, Vite React app, Express server, tsconfig, `.env.example` | `chore: scaffold monorepo` |
| 10–16 | Contracts | Zod schemas in `shared`: case, finding, recommendation, manifest, API envelope | `feat(shared): typed agent contracts` |
| 16–22 | Database | `schema.sql`, `db.ts`, repositories, seed with 4 cases | `feat(db): schema and synthetic seed cases` |
| 22–32 | Agents | 3 specialist agents + Recommendation rules, each with a manifest; `MockLlmClient` for explanations | `feat(agents): risk, document, identity, recommendation` |
| 32–40 | Orchestrator | `runAgent` (timeout, retry, validation), supervisor, early stop, autonomy gate, Action Executor, step logging | `feat(orchestrator): supervisor, autonomy gate and action executor` |
| 40–44 | API | Routes, validation middleware, error handler, decision endpoint | `feat(api): agents, cases, runs and human decision endpoints` |
| 44–53 | UI | Case list, case detail, agent manifest, Run review, decision card, findings, trace, human panel, Copy JSON | `feat(web): review workspace and trace timeline` |
| 53–57 | Tests | Supervisor + Recommendation + action-gating tests, 1 API test; run them on screen | `test: orchestrator decisions, retry and action gating` |
| 57–60 | Wrap up | README sections, `docs/planning/ai-usage.md`, final push, demo the 4 cases | `docs: README, AI usage and limitations` |

**Prepare before the session**

- [ ] Node 20, npm and Git installed; GitHub logged in on the terminal (`gh auth status`)
- [ ] Screen recorder tested (OBS, Loom or Snipping Tool), mic on, notifications off
- [ ] Your AI tool (Claude Code or Copilot) signed in and working
- [ ] Practise the build once on your own, so in the session you only make decisions, not discoveries
- [ ] Google Drive folder ready for the 2 recordings, shared as "Anyone with the link"

## Tests and submission

The tests target the decision logic and the failure handling, because a reviewer will judge those first.

**Automated tests (Vitest)**

| Test | Proves |
| --- | --- |
| Sanctions case → REJECT, and Identity/Document steps are `SKIPPED` | Early termination works |
| Missing address proof → REFER with that reason | Findings flow into the decision |
| Agent throws once → 2 attempts in the trace, final APPROVE | Retry works |
| Agent throws twice → REFER with "could not complete" | A failure never becomes an approval |
| Agent returns invalid shape → treated as failure | Zod guards agent output |
| Clean case in exception mode → case `APPROVED` by SYSTEM; in approval mode → `AWAITING_HUMAN`, case still `PENDING_REVIEW` | Both autonomy modes and action gating |
| API: `POST /runs/:id/decision` on a completed run → 409 | State rules enforced over HTTP |

**Decisions to explain in your own words (on the recording and in `ai-usage.md`)**

- Rules make the decision and the LLM only writes the explanation, so results are deterministic and auditable.
- A custom supervisor instead of a framework, to show control of state, retries and termination.
- Any agent failure forces REFER: safe by default.
- The Action Executor keeps AI recommendations separate from actions that change data.
- Zod contracts shared by both sides, so AI output and API input are checked the same way.

**Reply to Raghav (same format as his example)**

- [ ] Source code: GitHub repo link (public, or Raghav added)
- [ ] Session recording 1, Engineering Plan: Drive link
- [ ] Session recording 2, Project Execution: Drive link
- [ ] Docs: link to `docs/planning`
- [ ] Check every link in a private browser window before you send
