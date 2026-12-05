# PRD — Multi-Agent Onboarding Case Reviewer

## Problem and product summary

Bank onboarding reviewers check every new customer case by hand: documents, identity details and risk signals, often across several screens. This is slow, it is not consistent between reviewers, and the reason for a decision is hard to audit later.

The **Multi-Agent Onboarding Case Reviewer** splits this review into specialised AI agents. Each agent checks one area and returns typed findings. A supervisor combines them into one recommendation: **Approve**, **Reject** or **Refer for manual review**, with the reasons and a full execution trace. Two autonomy modes let the bank choose how much a human must check: every case, or only the exceptions.

This version is a working prototype that must be built and recorded in **one 60-minute session**, using synthetic data only. Every requirement below maps to an item in the assignment brief and to a time slot. Anything that does not fit is cut on purpose and listed as a known limitation.

## Goals and non-goals

**Goals**

1. Give a consistent, explainable recommendation for every onboarding case.
2. Make every decision auditable: which agent found what, in which order, on which attempt.
3. Let the bank control autonomy: full human approval, or human review only on exceptions.
4. Never turn a failure into an approval. Any agent that cannot finish forces *Refer*.
5. Keep agents independent and typed, so new checks can be added without rewriting the flow.

**Non-goals for this version**

- Real customer data, real KYC/AML provider integrations or real sanctions lists
- OCR or parsing of uploaded document images
- Login, roles and multi-reviewer workflows
- Production deployment, scaling and monitoring
- Fine-tuned or self-hosted models

## Users and user stories

| User | Need |
| --- | --- |
| Onboarding reviewer | Review cases faster and see exactly why the system recommends a decision |
| Compliance / audit officer | Replay any past decision with its evidence and who made the final call |
| Operations lead | Choose how much the system may decide on its own |

**User stories**

| ID | As a… | I want to… | So that… |
| --- | --- | --- | --- |
| US-1 | Reviewer | see a list of onboarding cases and open one | I can pick what to review |
| US-2 | Reviewer | create a new synthetic case from JSON | I can test new scenarios |
| US-3 | Reviewer | run a review and choose the autonomy mode | the system checks the case for me |
| US-4 | Reviewer | see each agent's findings and failed checks | I understand the problem areas |
| US-5 | Reviewer | see the final recommendation with reasons and confidence | I can trust or question it |
| US-6 | Reviewer | approve the recommendation or override it with a reason | a human stays in control |
| US-7 | Auditor | see the step-by-step execution trace, including retries and failures | I can audit how the decision was made |
| US-8 | Auditor | see past runs for a case and who decided | I can compare reviews over time |
| US-9 | Reviewer | copy the full result as JSON | I can attach it to a ticket or report |

## Functional requirements

All Must items are required by the brief and are built in the session. Could items are not built; they go in the README as next steps.

| ID | Requirement | Brief item it meets | Priority | Built at (min) |
| --- | --- | --- | --- | --- |
| FR-1 | Select one of 4 seeded synthetic cases (clean, missing document, sanctions hit, retry demo) | Create, upload or select a synthetic case | Must | 16–22 |
| FR-2 | Each case holds customer profile, identity, address, employment or company, supporting documents, risk indicators | Case information | Must | 10–16 |
| FR-3 | Every agent declares its **goal, input, output and role** in an agent manifest, shown in the UI | Defined goal, input, output and role; explicit responsibilities | Must | 22–32 |
| FR-4 | Document Completeness agent: required documents by customer type, expiry | At least 3 specialised agents | Must | 22–32 |
| FR-5 | Identity Consistency agent: name, date of birth, age ≥ 18, postcode across profile and documents | At least 3 specialised agents | Must | 22–32 |
| FR-6 | Risk Indicator agent: PEP, sanctions, high-risk country, income vs expected volume | At least 3 specialised agents | Must | 22–32 |
| FR-7 | Recommendation agent: APPROVE, REJECT or REFER, with confidence and at least 1 reason tied to a check | Final recommendation; explain its basis | Must | 22–32 |
| FR-8 | Supervisor runs agents in a fixed order and hands each one a Zod-validated typed input; agents never call each other | Supervisor; typed outputs; controlled hand-offs | Must | 32–40 |
| FR-9 | Workflow state machine with defined termination: normal end, early stop on a CRITICAL check, max 2 attempts per agent, 30 s run budget | Workflow state management; termination conditions | Must | 32–40 |
| FR-10 | Timeout + 1 retry per agent; a second failure or invalid output forces REFER, never APPROVE | Handle failure or incomplete output; retry handling | Must | 32–40 |
| FR-11 | Two autonomy modes: *Human approval required* and *Human review only on exception* | Two autonomy modes | Must | 32–40 |
| FR-12 | **Recommendation is not an action.** Agents only write a recommendation. A separate Action Executor changes the case status (`APPROVED`, `REJECTED`, `IN_MANUAL_REVIEW`) and only when the autonomy policy or a human allows it | Separation between AI recommendations and executable actions | Must | 32–40 |
| FR-13 | Reviewer approves the recommendation or overrides it with a required reason; the Action Executor then applies it | Human approval mode | Must | 40–44 |
| FR-14 | Save every run, agent attempt and executed action with time, input, output and actor (SYSTEM or HUMAN) | Auditability and explainability | Must | 16–40 |
| FR-15 | UI shows the agent manifest, execution trace, agent findings, recommendation, final outcome and case status | Display trace, findings and outcome | Must | 44–53 |
| FR-16 | Autonomy policy as one typed config object, plus a written autonomy roadmap (see below) | Credible path to autonomous operation | Must | 32–40 code, 57–60 README |
| FR-17 | At least 1 meaningful automated test (decision rules, retry, both modes, action gating) | Meaningful automated test | Must | 53–57 |
| FR-18 | README, `.env.example`, seed script, sample data, `docs/planning/ai-usage.md` | Submission contents | Must | 57–60 |
| FR-19 | Create a case from pasted JSON | Create or upload (optional; select already meets it) | Could | Not built |
| FR-20 | Live progress while agents run (Server-Sent Events) | – | Could | Not built |
| FR-21 | Real LLM by default (OpenAI client exists behind `LLM_PROVIDER`, mock is default) | Any LLM or mock | Could | Not built |

## Brief coverage checklist

Every engineering expectation and README item in the brief has a named place in the build. Tick each one off at the end of the session.

| Brief expectation | How this product meets it | Where |
| --- | --- | --- |
| Strong TypeScript usage | `strict: true`; types inferred from Zod schemas; no `any` | `packages/shared` |
| Clear frontend and backend separation | `web` and `server` packages; they share only types | Repo layout |
| Explicit agent responsibilities | Agent manifest: goal, input, output, role for each agent | FR-3 |
| Typed contracts between agents | `AgentFinding` and `Recommendation` schemas, validated on every hand-off | FR-8 |
| Workflow state management | `WorkflowState` + run status machine saved after each step | FR-9 |
| Controlled hand-offs | Only the supervisor passes data; agents never call each other | FR-8 |
| Defined termination conditions | Normal end, early stop, max attempts, run budget | FR-9 |
| Failure and retry handling | Timeout, 1 retry, failure → REFER | FR-10 |
| Auditability and explainability | Steps and actions saved; reasons tied to checks | FR-7, FR-14 |
| Separation of AI recommendation and executable action | Action Executor is the only code that changes case status | FR-12 |
| Credible path to autonomy | Typed autonomy policy + roadmap with gates | FR-16, roadmap below |
| "Not just functions called agents" | Each agent has its own goal, inputs it may read, output schema, and is shown in the trace | FR-3 |

- [ ] README: Architecture
- [ ] README: Agent responsibilities
- [ ] README: Workflow and orchestration approach
- [ ] README: Assumptions
- [ ] README: Completed functionality
- [ ] README: Known limitations
- [ ] README: Security considerations
- [ ] README: How the solution would be productionised
- [ ] README: How autonomy could be increased safely over time
- [ ] Repo: source code, setup steps, `.env.example`, sample data, seed script, test, clear commits
- [ ] AI tools used, and decisions made personally (`docs/planning/ai-usage.md`)
- [ ] Screen recording from repo creation to final demo

## 60-minute delivery scope

The scope is cut so that every Must item is done by minute 57, with 3 minutes for README and push. Rules decide outcomes and the LLM is mocked, which removes API setup time and makes the demo repeatable.

| Build fully | Keep simple on purpose | Do not build |
| --- | --- | --- |
| 4 agents, supervisor, retry, early stop | Agents are rule-based; mock LLM writes the explanation | Real LLM by default |
| Both autonomy modes + Action Executor | Synchronous `POST /runs` | Live streaming progress |
| SQLite schema, seed with 4 cases | Case selected from seed list | Create / upload case UI |
| Trace, findings, decision and human panel | One page, plain CSS | Login, roles, styling polish |
| Tests for rules, retry, modes, action gating | 1 API test | Full end-to-end UI tests |

**If the session runs late, cut in this order:** styling → run history view → API test (keep unit tests) → human override form (keep approve). Never cut validation, retry, the Action Executor, or the test.

## Autonomy roadmap

Autonomy grows one level at a time. Each level unlocks only after the previous level proves it agrees with human reviewers. The prototype builds levels 0 and 1; levels 2 and 3 are the documented path.

| Level | What the system may do alone | What still needs a human | Gate to reach it (example thresholds) |
| --- | --- | --- | --- |
| 0 – Recommend only | Recommend | Every decision | Built: mode *Human approval required* |
| 1 – Approve clean cases | Execute APPROVE when every agent passed and confidence ≥ 0.8 | All REJECT and REFER | Built: mode *Review only on exception* |
| 2 – Route referrals | Also move REFER cases straight into the manual-review queue | All REJECT; random 5% audit of auto-approvals | e.g. ≥ 95% agreement with reviewers over 500 cases |
| 3 – Reject on hard evidence | Also execute REJECT on a confirmed sanctions match | Overrides, appeals, random audits | e.g. confirmed match from a real screening provider + compliance sign-off |

The policy lives in one typed object, so moving up a level is a reviewed config change, not a code change:

```ts
export const autonomyPolicy = {
  level: 1,
  autoExecute: { APPROVE: { minConfidence: 0.8 }, REFER: false, REJECT: false },
  auditSampleRate: 0
} satisfies AutonomyPolicy;
```

Safety rails at every level: any agent failure forces REFER, a human can always override, and every executed action is logged with its actor and the policy level that allowed it.

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Type safety | TypeScript strict mode on frontend and backend; shared schemas are the single source of types |
| Validation | All API input and all agent output validated at runtime (Zod) |
| Explainability | Every decision has at least 1 human-readable reason linked to a failed or passed check |
| Auditability | Runs and steps are append-only; a completed run cannot be changed, only reviewed again |
| Safety by default | Errors, timeouts or invalid output can never produce APPROVE |
| Determinism | With the mock LLM, the same case and mode always give the same decision |
| Performance | A review run finishes in under 3 seconds with the mock LLM; hard limit 30 seconds per run |
| Security | Parameterised SQL only; no secrets in the repo (`.env.example` only); errors do not leak stack traces; synthetic data only |
| Maintainability | One file per agent; adding an agent needs no change to the other agents |
| Testability | Decision rules, retry and both autonomy modes covered by automated tests |
| Usability | One-page UI; a reviewer reaches a decision in 3 clicks: open case, Run review, Approve |

## Acceptance criteria and success measures

The prototype is accepted when each seeded case gives the expected result in both modes and the trace explains it.

| Case | Mode: Human approval required | Mode: Review only on exception |
| --- | --- | --- |
| Asha Verma (clean) | APPROVE recommended, status `AWAITING_HUMAN` | APPROVE, status `COMPLETED`, decided by SYSTEM |
| Kiran Rao (missing address proof) | REFER recommended, `AWAITING_HUMAN` | REFER, `AWAITING_HUMAN` |
| Nimbus Traders (sanctions hit) | REJECT, other agents `SKIPPED`, `AWAITING_HUMAN` | REJECT, `AWAITING_HUMAN` |
| Ravi Menon (identity fails once) | Trace shows attempt 1 failed, attempt 2 succeeded; APPROVE | Same trace; APPROVE, `COMPLETED` |

**More acceptance checks**

- [ ] Override without a reason is refused with a clear error
- [ ] A decision on a run that is not `AWAITING_HUMAN` returns HTTP 409
- [ ] Invalid case JSON returns HTTP 400 with the failing fields
- [ ] `npm test` passes; the repo has a README, `.env.example` and a seed script
- [ ] The case status changes only through the Action Executor; in approval mode it stays `PENDING_REVIEW` until a human acts
- [ ] Every executed action is saved with its actor (SYSTEM or HUMAN) and the autonomy level that allowed it
- [ ] The UI shows each agent's goal, input, output and role
- [ ] All 4 cases run inside 3 seconds each with the mock LLM

**Success measures for a real rollout (not measured in the prototype)**

- Share of clean cases auto-completed in exception mode
- Agreement rate between system recommendation and final human decision
- Average review time per case, before and after
- Zero approvals caused by an agent error

## Assumptions, risks and open questions

**Assumptions**

- All data is synthetic; document details are stored as structured fields, not files.
- Rules decide the outcome; the LLM (mocked by default) only writes the explanation text.
- One reviewer uses the tool; no login is needed for the prototype.
- "Sanctions list" and "high-risk countries" are small fixed lists in the seed data.

**Risks and mitigations**

| Risk | Mitigation |
| --- | --- |
| LLM returns wrong or badly shaped output | Schema validation; invalid output counts as a failure and forces REFER |
| Too many cases referred, so little time is saved | Tune thresholds; track the agreement rate before raising autonomy |
| Reviewers trust the system too much | Approval mode by default; reasons and evidence always shown; overrides logged |
| 60-minute build runs out of time | Fixed build order; cut UI polish first, never validation, retries or tests |

**Open questions (for a real rollout)**

- Which documents are required per customer type and region?
- What risk score threshold should send a case to manual review?
- Is a second reviewer needed for overrides (maker-checker)?
- How long must runs and traces be kept for audit?
