# Multi-Agent Onboarding Case Reviewer

A full-stack TypeScript app that reviews a **synthetic** bank onboarding case with four agents and recommends **APPROVE**, **REJECT** or **REFER** (manual review). A supervisor runs the agents and saves every attempt. A separate Action Executor changes the case status, and only after the autonomy gate or a human allows it.

The agents are deterministic rule checks written in TypeScript. **No real LLM is called.** A mock client stands in for the one part that words the reasons.

> All data is synthetic. This is a local prototype with no login: do not put real data in it or expose it to a network.

---

## Setup

**Requirement:** Node.js 22 (22.9 or later).

From the repository root:

```bash
npm install
cp .env.example .env   # Windows cmd: copy .env.example .env
npm run seed           # creates data/app.db with 4 synthetic cases
npm run dev            # API on http://127.0.0.1:4000, UI on http://localhost:5173
```

Tests and type checks:

```bash
npm test               # uses in-memory databases, so no seed is needed
npm run typecheck
```

**If something fails**

- **`npm install` fails while building `better-sqlite3`.** npm 10, which ships with Node 22, tries to compile it and needs a C++ toolchain. Run `npm install --ignore-scripts` instead: the package includes a prebuilt binary. npm 12 skips these build scripts itself and only prints a warning.
- **`npm run seed` fails with `EBUSY` on Windows.** Stop `npm run dev` first. Seeding deletes `data/app.db`, including all runs and the action log.
- **A port is in use.** `PORT` changes the API port. The UI port, 5173, is fixed in `web/vite.config.ts`.

Setup was checked on Windows 11 with Node 22.22.3 (npm 12.0.2 and 10.9.11). It has not been checked on macOS or Linux.

**Environment variables**

| Variable | Default | Effect |
| --- | --- | --- |
| `PORT` | `4000` | API port. The Vite proxy follows it. |
| `DB_PATH` | `./data/app.db` | SQLite file, relative to the repository root |
| `WEB_ORIGIN` | `http://localhost:5173` | Allowed CORS origin on the API |
| `LLM_PROVIDER` | `mock` | **Not read.** The mock is always used. |
| `OPENAI_API_KEY` | empty | **Not read.** There is no OpenAI client. |

The defaults match `.env.example`, so the app also starts without a `.env` file.

### Demo

Pick a case, pick a mode, click **Run review**, then **Approve recommendation** or **Override**.

| Seed case | Recommendation | Human approval required | Human review only on exception |
| --- | --- | --- | --- |
| Asha Verma | APPROVE | Waits for a reviewer | Approved by SYSTEM |
| Kiran Rao | REFER: address proof missing, postcode mismatch | Waits | Waits |
| Nimbus Traders Pvt Ltd | REJECT: sanctions flag; Document and Identity `SKIPPED` | Waits | Waits |
| Ravi Menon | APPROVE after a simulated Identity failure and one retry | Waits | Approved by SYSTEM |

A case can be decided only once. Stop the app and run `npm run seed` to repeat the demo.

### What the tests cover

| File | Covers |
| --- | --- |
| `server/src/__tests__/agents.test.ts` | Each specialist's checks, scores and boundaries; agent manifests |
| `server/src/__tests__/recommendation.test.ts` | APPROVE, REFER and REJECT; exceptions; LLM errors and timeout |
| `server/src/__tests__/supervisor.test.ts` | Both modes on all 4 cases, early stop, retry, timeouts, run budget, invalid output, action gating, human decisions |
| `server/src/__tests__/runs.api.test.ts` | Conflicts, failed-run override, input validation, error envelope, headers |
| `server/src/__tests__/repositories.test.ts` | Guarded status changes, step order, interrupted runs |
| `server/src/__tests__/health.test.ts` | Health route |
| `packages/shared/src/schemas.test.ts` | Field-limited agent inputs, date and override-reason validation |

There are no UI tests or end-to-end tests in the repository.

---

## Architecture

```text
web/       React 18 + Vite, one page
   |       HTTP + JSON, through the Vite /api proxy
server/    Express 5
   |         routes: Zod validation, one error handler
   |         supervisor: runAgent (timeout, retry, output check, step log)
   |                     RISK -> DOCUMENT -> IDENTITY -> RECOMMENDATION
   |                     autonomy gate
   |         Action Executor: the only code that changes case status
   |         repositories: all queries
SQLite     cases, review_runs, run_steps, case_actions

packages/shared/   Zod schemas and types used by web and server
```

| Path | Contents |
| --- | --- |
| `packages/shared/src` | Schemas for cases, agent contracts and the API; agent names |
| `server/src/routes`, `server/src/middleware` | HTTP layer |
| `server/src/orchestrator` | `supervisor.ts`, `runAgent.ts`, `autonomy.ts` |
| `server/src/agents` | The four agents, each exporting its manifest |
| `server/src/actions` | `actionExecutor.ts` |
| `server/src/db` | Schema, repositories, seed script and seed cases |
| `server/src/llm` | `LlmClient` interface and `MockLlmClient` |
| `web/src` | The page; `api.ts` is the only code that calls the API |

**Design choices**

- **Rules decide, the LLM only words the reasons.**
- **A custom supervisor**, with no agent framework.
- **Shared Zod schemas** validate request bodies, agent inputs and outputs, and the API responses the UI receives.
- **A recommendation is not an action.** Agents recommend; the Action Executor acts.

### API

Responses are `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| GET | `/api/agents` | Agent manifests |
| GET | `/api/cases` | Case list with status |
| GET | `/api/cases/:id` | One case with status |
| GET | `/api/cases/:id/runs` | Run history, newest first, without steps |
| POST | `/api/runs` | Start a review with `{ caseId, mode }`; returns the run and its trace |
| GET | `/api/runs/:id` | One run with its trace |
| POST | `/api/runs/:id/decision` | `{ action: "APPROVE" }`, or `{ action: "OVERRIDE", decision, reason }` |

`mode` is `HUMAN_APPROVAL_REQUIRED` or `REVIEW_ON_EXCEPTION`. Errors use 400 (invalid input), 404, 409 (state conflict), 413 (body too large) and 500.

---

## Agent responsibilities

Each agent exports a manifest (goal, input, output, role), served by `GET /api/agents` and shown in the UI. Agents do not call each other or the database. Each one receives only the fields it declares.

| Agent | Goal | Reads | Returns |
| --- | --- | --- | --- |
| `RISK` | Score the basic risk signals | `riskIndicators`, `employment` | `AgentFinding` |
| `DOCUMENT` | Check required documents are present and not expired | `documents`, `customerType` | `AgentFinding` |
| `IDENTITY` | Check name, date of birth, age and postcode match across profile and documents | `profile`, `identity`, `address`, `documents` | `AgentFinding` |
| `RECOMMENDATION` | Combine the findings into one decision with reasons | `findings`, `errors` | `Recommendation` |

### Checks

| Agent | A check fails when | Severity |
| --- | --- | --- |
| RISK | The sanctions flag is set | CRITICAL |
| RISK | The politically-exposed-person flag is set | HIGH |
| RISK | The country is on the high-risk list (only the placeholder code `XZ`) | HIGH |
| RISK | The industry contains a cash-intensive keyword | MEDIUM |
| RISK | Expected yearly volume is over twice the annual income (no income counts as 0) | MEDIUM |
| DOCUMENT | ID proof or address proof is missing (companies also need a company registration) | HIGH |
| DOCUMENT | The ID proof has no expiry date, or any document has expired | HIGH |
| IDENTITY | The customer is under 18 | HIGH |
| IDENTITY | A document name differs from the profile name | HIGH |
| IDENTITY | The ID proof has no date of birth, or a document's date of birth differs | HIGH |
| IDENTITY | The address proof has no postcode, or a document's postcode differs | HIGH |

A failed MEDIUM check adds 25 points, HIGH 40 and CRITICAL 100, capped at 100 per agent. A finding is `FAIL` if a HIGH or CRITICAL check failed, `WARN` if only lower ones did, and `PASS` otherwise.

### Recommendation rules (first match wins)

1. Any failed CRITICAL check: **REJECT**, confidence 0.95.
2. Any agent error or missing finding, any `FAIL` finding, or a total score of 60 or more: **REFER**, confidence 0.6.
3. Otherwise: **APPROVE**, confidence `1 - score / 100`.

A recommendation is an **exception** when it is not APPROVE, or its confidence is below 0.8.

The reasons list any agent that could not complete, then the failed checks as worded by the `LlmClient`. With nothing to report, the reason is "All checks passed". The LLM call has a 3-second limit and falls back to the check messages on any error. It cannot change the decision or the confidence.

---

## Workflow and orchestration approach

The supervisor is the only code that calls agents.

1. `POST /api/runs` refuses a case that is not `PENDING_REVIEW`, then creates a run with status `RUNNING`.
2. The supervisor runs `RISK`, `DOCUMENT` and `IDENTITY` one after another.
3. `runAgent` wraps every call: it saves the step before the agent starts, allows 5 seconds, validates the output with Zod, retries once and records each result.
4. A failed CRITICAL check stops early: the remaining specialists are recorded as `SKIPPED`.
5. The Recommendation agent runs the same way. The supervisor also refuses an APPROVE unless all three findings exist.
6. The autonomy gate decides who settles the run:
   - **Human approval required:** always `AWAITING_HUMAN`.
   - **Human review only on exception:** an APPROVE that is not an exception is `COMPLETED` by `SYSTEM`. Everything else is `AWAITING_HUMAN`.
   - If the case was decided while this run was in progress, the system does not act.
7. A reviewer approves the recommendation, or overrides it with a decision and a reason.
8. When a run completes, the Action Executor changes the case status and logs the action (actor, policy level, reason) in the same database transaction.

**Termination and failure**

- Each agent gets at most 2 attempts, and a run has a 30-second budget. Specialists are cut off at 25 seconds so that the Recommendation agent still has time.
- A specialist that fails twice is recorded as an error, the others still run, and the result cannot be APPROVE.
- If the Recommendation agent fails twice, the run is `FAILED` with no recommendation and the case is unchanged. Only an override can decide it.
- Any other unexpected error also marks the run `FAILED`. Runs still `RUNNING` after a crash are marked `FAILED` at the next start.

**States**

- Run: `RUNNING` becomes `AWAITING_HUMAN`, `COMPLETED` or `FAILED`. A human moves `AWAITING_HUMAN` to `COMPLETED`, or overrides `FAILED` to `COMPLETED`.
- Case: `PENDING_REVIEW` becomes `APPROVED`, `REJECTED` or `IN_MANUAL_REVIEW`, once.
- The API answers 409 for a decided case, a completed run, or an attempt to approve a failed run.

---

## Assumptions

- All data is synthetic. Documents are structured fields, not files.
- PEP and sanctions results arrive as true/false flags in the case data. The app screens nothing itself.
- The high-risk country list and the cash-intensive keywords are fixed in `server/src/agents/riskAgent.ts`.
- A document is valid through its expiry date. Dates are compared as UTC calendar days.
- Names are compared without regard to case or extra spacing, with punctuation treated as a space. Postcodes are compared ignoring spaces, hyphens and case.
- One reviewer on one machine, and one server process.

---

## Completed functionality

Each ticked item works. Server behaviour is covered by the automated tests. UI behaviour was checked with a scripted headless-browser run that is not part of the repository.

- [x] Four synthetic seed cases, listed with their status and selectable in the UI
- [x] Case details: profile, identity, address, employment or company, documents, risk indicators
- [x] Three specialist agents and a Recommendation agent, with their manifest in the UI
- [x] Supervisor with a fixed order, field-limited inputs and validated outputs
- [x] Early stop on a failed critical check
- [x] Per-agent timeout, one retry and a run budget; a failed agent never leads to APPROVE
- [x] Recommendation with decision, confidence and reasons (rules, with a mock LLM)
- [x] Two autonomy modes, chosen for each run
- [x] Action Executor as the only code that changes case status
- [x] Human approve, and override with a required reason; a failed run accepts only an override
- [x] UI: mode selector, Run review (disabled while running), decision, agent findings, execution trace, case status, Copy JSON, error messages, "Synthetic data" badge
- [x] Runs, agent attempts and executed actions saved to SQLite
- [x] Run history through the API
- [x] Interrupted runs marked `FAILED` at startup
- [x] Seed script, `.env.example` and automated tests

### Not built

- [ ] A real OpenAI client, or any real LLM. There is no `OpenAiLlmClient`, and `LLM_PROVIDER` and `OPENAI_API_KEY` are ignored.
- [ ] Creating or uploading a case, in the UI or the API
- [ ] Document upload, OCR or authenticity checks
- [ ] Real KYC, PEP or sanctions screening
- [ ] Run history in the UI
- [ ] Reading the action log (`case_actions`) through the API or the UI
- [ ] Live progress (Server-Sent Events) or background jobs
- [ ] Parallel agent execution
- [ ] Login, roles, reviewer identity or maker-checker
- [ ] Reversing a decision, or any next step for a case in `IN_MANUAL_REVIEW`
- [ ] A server-side setting that fixes the autonomy mode
- [ ] Autonomy levels 2 and 3, and random audit sampling (`auditSampleRate` is declared but unused)
- [ ] Database migrations
- [ ] Production build and start scripts, Docker, CI and linting
- [ ] UI tests and end-to-end tests
- [ ] Metrics, OpenTelemetry tracing, structured logging and alerts

---

## Known limitations

- A review runs inside the HTTP request.
- A timed-out agent is abandoned, not cancelled, and the retry is immediate. A blocking synchronous loop inside an agent could not be timed out.
- Confidence is a fixed value from the rules, not a probability.
- With the current checks, only a case with no failed check is auto-approved, because one MEDIUM failure already gives confidence 0.75. The "score of 60 or more" rule never decides anything by itself, because the two MEDIUM checks total 50.
- Companies are barely modelled. Every document name is compared with the company name, so a director's own ID fails, and there is no director or owner record. A company with no annual income fails the volume check if it expects any volume.
- `APPROVED`, `REJECTED` and `IN_MANUAL_REVIEW` are final.
- A run still waiting when its case is decided through another run stays `AWAITING_HUMAN`.
- The UI keeps results in page memory. After a reload it shows no earlier run, and a waiting run can then be decided only through the API.
- The UI does not refresh by itself.
- Only one server process is supported: at startup, every `RUNNING` run is treated as interrupted.
- The retry demo relies on a `simulateFailure` field in the case schema.

---

## Security considerations

### In the code

- The API listens on `127.0.0.1` only.
- Queries are fixed SQL with bound parameters. No query is built from input.
- Both write requests are validated with Zod. JSON bodies are limited to 100 KB.
- Agent output is validated before use, and each agent receives only the fields it declares.
- A case can be decided once. Status changes are guarded in SQL, run in a transaction with the action log, and come only from the Action Executor (a test enforces this).
- `helmet` default headers on API responses.
- The API's `Access-Control-Allow-Origin` header is always `WEB_ORIGIN`.
- Unexpected errors return a generic 500. The detail stays in the server log.
- The app needs no secrets and the server makes no outbound calls. `.env` and `data/` are git-ignored.
- The `LlmClient` interface receives check results, not the case record.

### Not in the code

Do not rely on any of these.

- **No authentication or authorisation.** Anyone who can reach the app can read every case and decide it.
- **No reviewer identity.** The log records `SYSTEM` or `HUMAN`, not who.
- **The caller chooses the autonomy mode.** A new run in "exception" mode can auto-approve a case that already has a run waiting for human approval.
- **Unrestricted override.** One person can turn a sanctions REJECT into APPROVE with any non-blank reason.
- **Cross-site writes through the dev server.** The Vite dev server accepts any `localhost` origin, so a page served from another local port can start reviews through port 5173, including one that auto-approves a case. It cannot read the responses. There is no CSRF token.
- **No `Host` header check on the API** (so no defence against DNS rebinding), no TLS and no rate limiting.
- **No security headers on the UI page**, which the Vite dev server serves.
- **Personal data is stored unencrypted**, including a copy of each agent's input in `run_steps`. Copy JSON includes those inputs. There is no masking, retention or deletion.
- **The audit trail is not tamper-proof.** Anyone with file access can edit `data/app.db`, and reseeding deletes it.
- **LLM output is checked for shape only.** A real model's wording would be shown unverified.
- **No dependency or secret scanning.**

---

## How the solution would be productionised

| Area | Today | Production |
| --- | --- | --- |
| Data store | SQLite file, schema created at start | PostgreSQL with migrations and an append-only audit table. Repository calls are synchronous today, so they and their callers would become async. |
| Execution | Inside the HTTP request | Job queue, progress events, idempotent run creation, cancellable timeouts, retry with backoff |
| Agents | Sequential; rules, lists and thresholds in code | Parallel after the risk gate, circuit breakers, versioned rules recorded on each run, real providers behind the agent interfaces |
| LLM | Mock | A real provider with structured output, a check that reasons match the failed checks, prompt versioning and a labelled evaluation set |
| Access | None | SSO, roles, reviewer identity on every action, maker-checker for overrides |
| Web | Vite dev server | Built files and API on one origin behind TLS, security headers, `Host` and `Origin` checks, CSRF protection, rate limits |
| Data protection | Plain text | Encryption at rest, fewer stored inputs, masked logs, retention and deletion |
| Operations | `npm run dev` | Build and start scripts, containers, CI (typecheck, tests, lint, dependency scan), structured logs, per-step traces, alerts on failures and REFER rate, backups |

---

## How autonomy could be increased safely over time

| Level | System may do alone | Still needs a human | Status |
| --- | --- | --- | --- |
| 0: Recommend only | Recommend | Every decision | Built (*Human approval required*) |
| 1: Approve clean cases | Execute an APPROVE that is not an exception | REFER, REJECT and doubtful approvals | Built (*Human review only on exception*) |
| 2: Route referrals | Also move REFER cases to manual review | All REJECT; random audit of approvals | Not built. Example gate: at least 95% agreement with reviewers over 500 cases |
| 3: Reject on hard evidence | Also execute a REJECT on a confirmed sanctions match | Overrides, appeals, audits | Not built. Needs a real screening provider and compliance sign-off |

**The policy object cannot raise the level by itself.** `autonomyPolicy` in `server/src/orchestrator/autonomy.ts` can make level 1 stricter or switch it off. Levels 2 and 3 need code changes: the gate also requires a recommendation that is not an exception, and every REFER and REJECT is one. The `level` number is only written to the action log.

**Build these before going further**

1. A server-side policy with a kill switch, so that the caller cannot choose the mode.
2. Reviewer identity and roles.
3. A way to reverse a system decision. Today an auto-approval is final.
4. Random audits of automatic decisions.
5. An agreement report. Each run already stores both the recommendation and the final decision.
6. Real data providers, tested on labelled cases.

**Then raise one level at a time.** Run the next level in shadow first (record what it would have done, but act as before), compare it with reviewers, release it for a small share of low-risk cases, and drop back automatically if overrides, reversals or agent failures rise.

**Safety rails that exist today:** a failed agent cannot produce APPROVE, APPROVE needs all three findings, the LLM cannot change a decision, and only the Action Executor acts, logging the actor and policy level.

---

## AI tools used

| Tool | Used for |
| --- | --- |
| Claude Code (Anthropic), using Claude Sonnet 5.5 | Writing the code, tests and this README from step-by-step prompts based on `docs/planning`, and running the checks |

<!-- Add any other tools you used. -->

### My own decisions

<!-- Write these in your own words. -->

1.
2.
3.

---

## Planning documents

[`docs/planning`](docs/planning/) holds the PRD, the technical design, the engineering plan and an AI usage template. They describe the intended design. Where they differ from this README, this README matches the code. The main differences:

- Node 22 is used, not Node 20.
- There is no OpenAI client and no `LLM_PROVIDER` switch.
- The high-risk country list is in `riskAgent.ts`, not in the seed data. There is no sanctions list, only a flag on the case.
- Runs have no `PENDING` status.
- The autonomy level cannot be raised by editing the policy object alone.
