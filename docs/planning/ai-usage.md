# AI Usage and Personal Decisions

> Draft written by Claude Code from the planning documents and the session prompts.

## AI development tools used

| Tool | What I used it for |
| --- | --- |
| Claude Code (Anthropic), using Claude Sonnet 5.5 | Scaffolding, shared Zod schemas, database layer, the four agents, supervisor and Action Executor, API, UI, tests and README, from step-by-step prompts |

## Decisions I made myself

1. **Rules decide the outcome; the LLM only explains it.**
   A banking decision has to be repeatable, testable and auditable.
2. **Custom TypeScript supervisor instead of a framework.**
   It gives full control of state, retries and termination, and is easy to explain.
3. **Risk agent runs first so a sanctions hit stops the run early.**
   A sanctions hit rejects the case whatever the other checks find.
4. **Any agent failure forces REFER, never APPROVE.**
   A check that did not run must never count as a pass.
5. **A separate Action Executor is the only code that changes case status.**
   Recommendations stay apart from actions, and every status change is logged in one place.
6. **Shared Zod contracts validate every agent output and API input.**
   One definition gives both the TypeScript types and the runtime checks.

## Where I changed or rejected AI-generated code

Changes I asked for that depart from the planning documents:

- Each agent has its own input schema with only the fields it reads, instead of receiving the whole case.
- APPROVE requires all three specialist findings.
- A failed run can be decided by an override with a reason. The plan allowed decisions only on waiting runs.

## How I checked the AI output

Run by Claude Code during the session:

- `npm test` (100 tests passing) and `npm run typecheck`
- A scripted headless-browser pass of the UI, which is not part of the repository
- Setup from a clean copy of the repository

My own checks:

- <!-- What did you run or read yourself? -->
