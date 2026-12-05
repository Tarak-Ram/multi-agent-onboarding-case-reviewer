# Technical Design — Multi-Agent Onboarding Case Reviewer

## Overview and key design decisions

The system is a TypeScript monorepo: a React UI, an Express API, a custom supervisor that runs 4 agents, an Action Executor, and SQLite for cases, runs, actions and the audit trace. Shared Zod schemas define every contract. Requirements are in [prd.md](./prd.md).

| # | Decision | Alternative considered | Why this choice |
| --- | --- | --- | --- |
| D1 | Rules decide APPROVE / REJECT / REFER; the LLM only writes the explanation | LLM decides the outcome | Deterministic, testable and auditable; safe for a banking decision |
| D2 | Custom TypeScript supervisor | LangGraph.js, CrewAI | Full control of state, retries and termination; less setup in 60 minutes; easy to explain |
| D3 | Zod schemas in a shared package | Hand-written TS interfaces | Runtime validation of AI output and API input, with types inferred from the same source |
| D4 | Sequential agent execution with early stop | Parallel execution | Simple trace order; a sanctions hit can skip the rest; parallel is a later optimisation |
| D5 | Any agent failure forces REFER | Ignore the failed agent | A missing check must never become an approval |
| D6 | SQLite via `better-sqlite3` | PostgreSQL | No server to install; swap to Postgres behind the repository layer later |
| D7 | Synchronous `POST /runs` | Background job + SSE | Fits the time box; SSE is listed as the production upgrade |
| D8 | `LlmClient` interface with a mock default | Direct OpenAI SDK calls | Demo works offline and the same way every time; provider is swapped by env |
| D9 | Separate Action Executor | Agents or supervisor update case status | Keeps AI recommendations apart from executable actions; one audited place for every status change |

## Review run sequence

![Review run sequence: UI, API, supervisor, agents, SQLite](./images/review-run-sequence.png)

The supervisor writes the run and each agent attempt to SQLite as it goes, so even a run that crashes halfway leaves a trace. The human decision is a separate call, accepted only while the run is waiting. When a decision is final (auto-allowed by the policy, or made by a human), the Action Executor applies it to the case.

## Components and module responsibilities

Each module has one reason to change. Agents never call each other or the database; only the supervisor does.

| Module | Location | Responsibility | Depends on |
| --- | --- | --- | --- |
| Shared contracts | `packages/shared` | Zod schemas and inferred types for cases, findings, recommendation, API envelopes | zod |
| Web client | `web/src` | Case list, case detail, agent manifest, run review, trace, human decision; typed `api.ts` fetch client | shared |
| HTTP layer | `server/src/routes`, `middleware` | Routing, request validation, response envelope, error mapping | shared, orchestrator, repositories |
| Supervisor | `server/src/orchestrator/supervisor.ts` | Workflow state machine, agent order, early stop, final status | agents, runAgent, autonomy, repositories |
| runAgent | `server/src/orchestrator/runAgent.ts` | Timeout, one retry, output validation, step logging | shared, repositories |
| Autonomy gate | `server/src/orchestrator/autonomy.ts` | Decide `COMPLETED` vs `AWAITING_HUMAN` from the autonomy policy + recommendation | shared |
| Action Executor | `server/src/actions/actionExecutor.ts` | The only code that changes case status; logs every action with actor and policy level | repositories |
| Agents | `server/src/agents/*` | Pure checks on one slice of the case; return `AgentFinding` or `Recommendation`; each exports its manifest | shared, LlmClient |
| LLM client | `server/src/llm` | `explain()` text for reasons; mock or OpenAI | env config |
| Repositories | `server/src/db/repositories.ts` | All SQL, prepared statements only | better-sqlite3 |

## Interfaces

All types come from Zod schemas with `z.infer`, so the compiler and the runtime checks always agree.

**Onboarding case (`packages/shared/src/case.ts`)**

```ts
export const DocumentInfo = z.object({
  type: z.enum(["ID_PROOF", "ADDRESS_PROOF", "INCOME_PROOF", "COMPANY_REGISTRATION"]),
  nameOnDocument: z.string(),
  dobOnDocument: z.string().optional(),     // ISO date
  postcodeOnDocument: z.string().optional(),
  expiresOn: z.string().optional()          // ISO date
});

export const OnboardingCase = z.object({
  id: z.string(),
  customerType: z.enum(["INDIVIDUAL", "COMPANY"]),
  profile: z.object({ fullName: z.string().min(1), email: z.string().email() }),
  identity: z.object({ dateOfBirth: z.string(), nationality: z.string() }),
  address: z.object({ line1: z.string(), city: z.string(), postcode: z.string(), country: z.string() }),
  employment: z.object({
    employer: z.string().optional(),
    annualIncome: z.number().nonnegative().optional(),
    companyName: z.string().optional(),
    industry: z.string().optional()
  }),
  documents: z.array(DocumentInfo),
  riskIndicators: z.object({
    isPep: z.boolean(),
    sanctionsHit: z.boolean(),
    country: z.string(),
    expectedMonthlyVolume: z.number().nonnegative()
  }),
  simulateFailure: z.enum(["DOCUMENT", "IDENTITY", "RISK"]).optional() // demo only
});
export type OnboardingCase = z.infer<typeof OnboardingCase>;
```

**Agent contract (`packages/shared/src/contracts.ts`)**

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

export interface AgentManifest {
  name: AgentName;
  goal: string;          // e.g. "Check required documents are present and not expired"
  reads: string[];       // case fields this agent may read
  output: "AgentFinding" | "Recommendation";
  role: string;          // its place in the workflow
}

export interface AgentContext {
  runId: string;
  attempt: number;
  llm: LlmClient;
  now: () => Date; // injected for testable expiry checks
}

export interface Agent<I, O> {
  manifest: AgentManifest;
  timeoutMs: number;
  outputSchema: z.ZodType<O>;
  run(input: I, ctx: AgentContext): Promise<O>;
}
```

**LLM client (`server/src/llm/LlmClient.ts`)**

```ts
export interface LlmClient {
  explain(input: {
    decision: Decision;
    failedChecks: Check[];
    findings: AgentFinding[];
  }): Promise<string[]>; // short reasons, one per line
}
```

The OpenAI client sends a system prompt that says: *use only the checks given, do not invent facts, return JSON `{ "reasons": string[] }`*. Its output is parsed with Zod. If parsing fails, the Recommendation agent falls back to the check messages, so the decision never depends on the LLM.

## Orchestration algorithm

The supervisor keeps one `WorkflowState`, runs agents through `runAgent`, and saves the run status after every agent. `runAgent` owns timeout, retry and validation, so agents stay simple pure functions.

**runAgent: timeout, retry, validation, logging**

```ts
const MAX_ATTEMPTS = 2;

export async function runAgent<I, O>(agent: Agent<I, O>, input: I, state: WorkflowState, deps: Deps)
  : Promise<{ ok: true; output: O } | { ok: false; error: string }> {
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const stepId = deps.steps.start(state.runId, agent.manifest.name, attempt, input);
    const t0 = Date.now();
    try {
      const raw = await withTimeout(agent.run(input, { ...deps.ctx, attempt }), agent.timeoutMs);
      const parsed = agent.outputSchema.safeParse(raw);
      if (!parsed.success) throw new InvalidOutputError(parsed.error.message);
      deps.steps.succeed(stepId, parsed.data, Date.now() - t0);
      return { ok: true, output: parsed.data };
    } catch (err) {
      lastError = toMessage(err);
      deps.steps.fail(stepId, lastError, Date.now() - t0);
    }
  }
  return { ok: false, error: lastError };
}
```

**Supervisor**

```ts
export async function reviewCase(c: OnboardingCase, mode: Mode, deps: Deps): Promise<Run> {
  const state = deps.runs.create(c.id, mode);                 // status RUNNING
  const order = [riskAgent, documentAgent, identityAgent];     // risk first enables early stop

  for (const agent of order) {
    if (isCritical(state)) { deps.steps.skip(state.runId, agent.manifest.name); continue; }
    const res = await runAgent(agent, c, state, deps);
    if (res.ok) state.findings[agent.manifest.name] = res.output;
    else state.errors.push({ agent: agent.manifest.name, message: res.error });
  }

  const rec = await runAgent(recommendationAgent, { findings: state.findings, errors: state.errors }, state, deps);
  if (!rec.ok) return deps.runs.finish(state, { status: "FAILED" });

  state.recommendation = rec.output;
  const gate = applyAutonomy(deps.policy, mode, rec.output);
  if (gate.status === "COMPLETED") {
    deps.actions.execute(c.id, rec.output.decision, { actor: "SYSTEM", policyLevel: deps.policy.level, runId: state.runId });
  }
  return deps.runs.finish(state, gate);
}
```

Risk runs first so a sanctions hit (`CRITICAL`) skips the other two agents. `isCritical` reads the findings collected so far.

**Autonomy gate**

```ts
export function applyAutonomy(policy: AutonomyPolicy, mode: Mode, r: Recommendation) {
  const rule = policy.autoExecute[r.decision];
  const allowed = mode === "REVIEW_ON_EXCEPTION" && !r.isException
    && rule !== false && r.confidence >= rule.minConfidence;
  return allowed
    ? { status: "COMPLETED", finalDecision: r.decision, decidedBy: "SYSTEM" }
    : { status: "AWAITING_HUMAN" };
}
```

**Action Executor**

```ts
const STATUS_FOR: Record<Decision, CaseStatus> = {
  APPROVE: "APPROVED", REJECT: "REJECTED", REFER: "IN_MANUAL_REVIEW"
};

export function execute(caseId: string, decision: Decision, meta: ActionMeta) {
  repo.cases.setStatus(caseId, STATUS_FOR[decision]);   // the only status write in the system
  repo.actions.insert({ caseId, decision, ...meta });   // audit: actor, policy level, run, time
}
```

**Recommendation rules (pure function, unit tested)**

1. Any check with severity `CRITICAL` → REJECT, confidence 0.95
2. Any agent error, any finding `FAIL`, or summed score ≥ 60 → REFER, confidence 0.6
3. Otherwise APPROVE, confidence = 1 − score / 100

`isException` = decision is not APPROVE, or confidence < 0.8.

**Termination**: the run ends when the Recommendation step finishes or fails, with at most 2 attempts per agent (8 agent calls in the worst case) and a 30-second run budget checked before each step.

## Data design

The database has 4 tables: one case has many review runs, one run has many ordered steps, and every executed action is logged. Runs, steps and actions are only inserted or moved forward in status, never deleted, so they form the audit log.

| Table | Key columns | Notes |
| --- | --- | --- |
| `cases` | `id`, `customer_type`, `display_name`, `status`, `payload_json`, `created_at` | `status`: `PENDING_REVIEW` → `APPROVED` / `REJECTED` / `IN_MANUAL_REVIEW`; changed only by the Action Executor |
| `review_runs` | `id`, `case_id`, `mode`, `status`, `recommendation_json`, `final_decision`, `decided_by`, `override_reason`, `started_at`, `finished_at` | Status moves only forward: RUNNING → AWAITING_HUMAN / COMPLETED / FAILED |
| `run_steps` | `id`, `run_id`, `seq`, `agent`, `attempt`, `status`, `input_json`, `output_json`, `error`, `duration_ms` | `seq` gives the trace order; one row per attempt |
| `case_actions` | `id`, `case_id`, `run_id`, `decision`, `actor`, `policy_level`, `reason`, `created_at` | One row per executed action |

**Indexes**: `review_runs(case_id, started_at)` for run history; `run_steps(run_id, seq)` for the trace; `case_actions(case_id, created_at)` for the action log.

**Integrity rules in code**

- The human decision update runs `UPDATE review_runs SET … WHERE id = ? AND status = 'AWAITING_HUMAN'`. Zero rows changed → HTTP 409. This prevents double decisions.
- An override stores both the system recommendation and the human decision, so they can be compared later.
- `seed.ts` deletes and re-creates the database file, so every demo starts from the same state.

## API specification

Base path is `/api`. Every response is `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`.

| Method | Path | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| GET | `/health` | – | 200 `{ status: "ok" }` | – |
| GET | `/agents` | – | 200 list of agent manifests | – |
| GET | `/cases` | – | 200 list of `{ id, displayName, customerType, status }` | – |
| GET | `/cases/:id` | – | 200 `OnboardingCase` + status | 404 `CASE_NOT_FOUND` |
| POST | `/runs` | `{ caseId, mode }` | 201 run with recommendation and steps | 400, 404 |
| GET | `/runs/:id` | – | 200 run with steps | 404 `RUN_NOT_FOUND` |
| GET | `/cases/:id/runs` | – | 200 run history, newest first | 404 |
| POST | `/runs/:id/decision` | `{ action, decision?, reason? }` | 200 updated run | 400, 404, 409 `RUN_NOT_AWAITING_HUMAN` |

**Example: start a review**

```http
POST /api/runs
Content-Type: application/json

{ "caseId": "case-kiran-rao", "mode": "REVIEW_ON_EXCEPTION" }
```

```json
{
  "ok": true,
  "data": {
    "id": "run_01",
    "caseId": "case-kiran-rao",
    "mode": "REVIEW_ON_EXCEPTION",
    "status": "AWAITING_HUMAN",
    "recommendation": {
      "decision": "REFER",
      "confidence": 0.6,
      "isException": true,
      "reasons": [
        "Address proof is missing.",
        "Postcode on profile does not match the ID document."
      ]
    },
    "steps": [
      { "seq": 1, "agent": "RISK", "attempt": 1, "status": "SUCCEEDED", "durationMs": 4 },
      { "seq": 2, "agent": "DOCUMENT", "attempt": 1, "status": "SUCCEEDED", "durationMs": 3 },
      { "seq": 3, "agent": "IDENTITY", "attempt": 1, "status": "SUCCEEDED", "durationMs": 3 },
      { "seq": 4, "agent": "RECOMMENDATION", "attempt": 1, "status": "SUCCEEDED", "durationMs": 6 }
    ]
  }
}
```

**Example: human override**

```http
POST /api/runs/run_01/decision
Content-Type: application/json

{ "action": "OVERRIDE", "decision": "REJECT", "reason": "Customer could not provide address proof after follow-up." }
```

## Error handling and security

Errors are typed, mapped in one place, and never change a decision to APPROVE.

| Error | Where raised | Handling |
| --- | --- | --- |
| `ValidationError` (Zod) | Request middleware | 400 with field paths in `details` |
| `NotFoundError` | Repositories | 404 with a code such as `CASE_NOT_FOUND` |
| `ConflictError` | Decision endpoint | 409 `RUN_NOT_AWAITING_HUMAN` |
| `AgentTimeoutError`, `InvalidOutputError`, agent exception | `runAgent` | Retry once; then logged as a failed step and the decision becomes REFER |
| Recommendation agent fails twice | Supervisor | Run status `FAILED`; the UI shows "manual review needed" |
| Anything else | Central error handler | 500 `INTERNAL_ERROR`; full error logged on the server only |

**Security measures in the prototype**

- Prepared statements for all SQL; no SQL is ever built from user input or LLM output
- Zod validation on every request body and every agent output; JSON body limit 100 KB
- Secrets only in `.env`; the repo ships `.env.example`; the OpenAI key is never sent to the browser
- `helmet` security headers and CORS limited to the Vite dev origin
- The LLM prompt contains only the checks, not the full case, so less personal data leaves the system
- Agents cannot change case status; only the Action Executor can, after the policy or a human allows it
- Synthetic data only; the UI shows a "Synthetic data" badge

## Testing strategy

Tests focus on decisions and failure paths. Agents get a fake `LlmClient` and a fixed `now()`, so every test is deterministic.

| Level | Tool | What is covered |
| --- | --- | --- |
| Unit | Vitest | Recommendation rules (all 3 outcomes + confidence), `applyAutonomy` in both modes, each agent's checks on small case fixtures |
| Orchestrator | Vitest with in-memory SQLite (`:memory:`) | Early stop on sanctions; retry after one failure; REFER after two failures; invalid agent output treated as failure; step order in `run_steps`; case status changes only through the Action Executor |
| API | Vitest + Supertest | `POST /runs` returns a trace; decision endpoint returns 409 on a completed run; 400 on invalid input |
| Manual demo | Browser | The 4 seed cases in both modes, as in the PRD acceptance table |

Command: `npm test` runs all levels in under 5 seconds.

## Path to production

The prototype keeps every seam needed to grow: repositories hide the database, `LlmClient` hides the provider, `runAgent` is the one place for retries and limits, and the Action Executor is the one place for actions.

| Area | Prototype | Production |
| --- | --- | --- |
| Database | SQLite file | PostgreSQL with migrations (Prisma or Knex); append-only audit table |
| Execution | Synchronous HTTP request | Job queue (BullMQ + Redis); progress over Server-Sent Events; idempotent run IDs |
| Agents | Sequential | Independent agents in parallel after the risk gate; per-agent circuit breaker |
| LLM | Mock by default | Provider with structured output; prompt versioning; evaluation set of labelled cases before each change |
| Access | No login | SSO, reviewer and supervisor roles; maker-checker for overrides |
| Data | Synthetic | PII encryption at rest, masking in logs, retention policy |
| Integrations | Fixed lists | Real KYC, document OCR and sanctions screening providers behind agent interfaces |
| Operations | Local `npm run dev` | Docker images, CI (lint, typecheck, test), OpenTelemetry traces per agent step, alerts on REFER rate and agent failures |
