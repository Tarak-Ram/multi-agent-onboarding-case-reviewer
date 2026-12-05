# AI Usage and Personal Decisions

> Fill this in **in your own words** after the session. The brief asks you to disclose which AI tools you used and which decisions you made yourself.

## AI development tools used

| Tool | What I used it for |
| --- | --- |
| <!-- e.g. Claude Code --> | <!-- e.g. scaffolding, writing Zod schemas, generating test cases --> |
| <!-- e.g. GitHub Copilot --> | <!-- e.g. inline completions in React components --> |

## Decisions I made myself

<!-- Explain each one in 1–2 sentences, in your own words. -->

1. **Rules decide the outcome; the LLM only explains it.**
   <!-- Why? -->
2. **Custom TypeScript supervisor instead of a framework.**
   <!-- Why? -->
3. **Risk agent runs first so a sanctions hit stops the run early.**
   <!-- Why? -->
4. **Any agent failure forces REFER, never APPROVE.**
   <!-- Why? -->
5. **A separate Action Executor is the only code that changes case status.**
   <!-- Why? -->
6. **Shared Zod contracts validate every agent output and API input.**
   <!-- Why? -->

## Where I changed or rejected AI-generated code

<!-- Give 1–3 real examples from the session, e.g. "The AI let the supervisor update case status directly; I moved that into the Action Executor." -->

-
-

## How I checked the AI output

<!-- e.g. ran the tests, read every schema, ran the 4 seed cases in both modes. -->

-
