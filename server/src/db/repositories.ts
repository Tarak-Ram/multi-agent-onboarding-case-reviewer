// All SQL lives here. Statements are constant text with bound parameters.
// Every status change names the status it moves from, so an illegal transition changes no row.
import {
  CaseAction,
  CaseDetail,
  CaseSummary,
  OnboardingCase,
  Run,
  RunStep,
  RunSummary,
  type AgentName,
  type CaseStatus,
  type Decision,
  type Mode,
  type Recommendation
} from "@onboarding/shared";
import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "../errors";

export type FinishResult =
  | { status: "AWAITING_HUMAN"; recommendation: Recommendation }
  | { status: "COMPLETED"; recommendation: Recommendation; finalDecision: Decision; decidedBy: "SYSTEM" }
  | { status: "FAILED" };

export interface HumanDecision {
  finalDecision: Decision;
  overrideReason?: string;
}

export type NewCaseAction = Omit<CaseAction, "id" | "createdAt">;

type Row = Record<string, unknown>;

const SELECT_RUN = `
  SELECT id, case_id AS caseId, mode, status, recommendation_json AS recommendation,
         final_decision AS finalDecision, decided_by AS decidedBy, override_reason AS overrideReason,
         started_at AS startedAt, finished_at AS finishedAt
    FROM review_runs`;

/** SQL NULL means "absent" in the shared schemas. */
const withoutNulls = (row: unknown): Row =>
  Object.fromEntries(Object.entries(row as Row).filter(([, value]) => value !== null));

const toJson = (value: unknown): string | null => (value === undefined ? null : JSON.stringify(value));
const fromJson = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : undefined);

const toRunSummary = (row: unknown): RunSummary => {
  const run = withoutNulls(row);
  return RunSummary.parse({ ...run, recommendation: fromJson(run.recommendation) });
};

const toRunStep = (row: unknown): RunStep => {
  const step = withoutNulls(row);
  return RunStep.parse({ ...step, input: fromJson(step.input), output: fromJson(step.output) });
};

export function createRepositories(db: Database.Database) {
  const cases = {
    insert(input: OnboardingCase): void {
      const c = OnboardingCase.parse(input);
      db.prepare("INSERT INTO cases (id, customer_type, display_name, payload_json) VALUES (?, ?, ?, ?)").run(
        c.id,
        c.customerType,
        c.profile.fullName,
        JSON.stringify(c)
      );
    },

    list(): CaseSummary[] {
      return db
        .prepare(
          `SELECT id, display_name AS displayName, customer_type AS customerType, status
             FROM cases ORDER BY display_name`
        )
        .all()
        .map((row) => CaseSummary.parse(row));
    },

    get(id: string): CaseDetail {
      const row = db.prepare("SELECT payload_json AS payload, status FROM cases WHERE id = ?").get(id) as
        | { payload: string; status: string }
        | undefined;
      if (!row) throw new NotFoundError("CASE_NOT_FOUND", `Case ${id} not found`);
      return CaseDetail.parse({ ...OnboardingCase.parse(JSON.parse(row.payload)), status: row.status });
    },

    /** PENDING_REVIEW -> decided. Only the Action Executor may call this. */
    setStatus(id: string, status: Exclude<CaseStatus, "PENDING_REVIEW">): void {
      const { changes } = db
        .prepare("UPDATE cases SET status = ? WHERE id = ? AND status = 'PENDING_REVIEW'")
        .run(status, id);
      if (changes === 0) {
        cases.get(id); // throws CASE_NOT_FOUND for an unknown id
        throw new ConflictError("CASE_NOT_PENDING_REVIEW", `Case ${id} is not pending review`);
      }
    }
  };

  /** Explains why a guarded run change matched no row. */
  function refuseRunChange(id: string, code: "RUN_NOT_RUNNING" | "RUN_NOT_AWAITING_HUMAN"): never {
    const { status } = runs.get(id); // throws RUN_NOT_FOUND for an unknown id
    throw new ConflictError(code, `Run ${id} is ${status}`);
  }

  const runs = {
    create(caseId: string, mode: Mode): Run {
      const id = `run_${randomUUID()}`;
      const { changes } = db
        .prepare(
          `INSERT INTO review_runs (id, case_id, mode, status)
           SELECT ?, id, ?, 'RUNNING' FROM cases WHERE id = ?`
        )
        .run(id, mode, caseId);
      if (changes === 0) throw new NotFoundError("CASE_NOT_FOUND", `Case ${caseId} not found`);
      return runs.get(id);
    },

    get(id: string): Run {
      const row = db.prepare(`${SELECT_RUN} WHERE id = ?`).get(id);
      if (!row) throw new NotFoundError("RUN_NOT_FOUND", `Run ${id} not found`);
      const stepRows = db
        .prepare(
          `SELECT seq, agent, attempt, status, input_json AS input, output_json AS output,
                  error, duration_ms AS durationMs
             FROM run_steps WHERE run_id = ? ORDER BY seq`
        )
        .all(id);
      return Run.parse({ ...toRunSummary(row), steps: stepRows.map(toRunStep) });
    },

    /** Newest first. */
    listByCase(caseId: string): RunSummary[] {
      cases.get(caseId);
      return db
        .prepare(`${SELECT_RUN} WHERE case_id = ? ORDER BY started_at DESC, rowid DESC`)
        .all(caseId)
        .map(toRunSummary);
    },

    /** RUNNING -> AWAITING_HUMAN | COMPLETED | FAILED */
    finish(id: string, result: FinishResult): Run {
      const { changes } = db
        .prepare(
          `UPDATE review_runs
              SET status = @status,
                  recommendation_json = @recommendation,
                  final_decision = @finalDecision,
                  decided_by = @decidedBy,
                  finished_at = CASE WHEN @status = 'AWAITING_HUMAN' THEN NULL
                                     ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now') END
            WHERE id = @id AND status = 'RUNNING'`
        )
        .run({
          id,
          status: result.status,
          recommendation: result.status === "FAILED" ? null : JSON.stringify(result.recommendation),
          finalDecision: result.status === "COMPLETED" ? result.finalDecision : null,
          decidedBy: result.status === "COMPLETED" ? result.decidedBy : null
        });
      if (changes === 0) refuseRunChange(id, "RUN_NOT_RUNNING");
      return runs.get(id);
    },

    /**
     * AWAITING_HUMAN -> COMPLETED, or FAILED -> COMPLETED when an override reason is given.
     * Once only. The system recommendation is kept.
     */
    decide(id: string, decision: HumanDecision): Run {
      const { changes } = db
        .prepare(
          `UPDATE review_runs
              SET status = 'COMPLETED', final_decision = @finalDecision, decided_by = 'HUMAN',
                  override_reason = @overrideReason, finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = @id
              AND (status = 'AWAITING_HUMAN' OR (status = 'FAILED' AND @overrideReason IS NOT NULL))`
        )
        .run({ id, finalDecision: decision.finalDecision, overrideReason: decision.overrideReason ?? null });
      if (changes === 0) refuseRunChange(id, "RUN_NOT_AWAITING_HUMAN");
      return runs.get(id);
    },

    /**
     * Startup only: a run that is still RUNNING then was cut off. RUNNING -> FAILED, and its
     * open step STARTED -> FAILED. Returns the number of runs changed.
     */
    failInterrupted(): number {
      return db.transaction(() => {
        db.prepare(
          `UPDATE run_steps SET status = 'FAILED', error = 'Interrupted by a server restart'
            WHERE status = 'STARTED' AND run_id IN (SELECT id FROM review_runs WHERE status = 'RUNNING')`
        ).run();
        return db
          .prepare(
            `UPDATE review_runs SET status = 'FAILED', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE status = 'RUNNING'`
          )
          .run().changes;
      })();
    }
  };

  /** Adds a step only while the run is RUNNING, so a finished trace cannot grow. */
  function insertStep(
    runId: string,
    agent: AgentName,
    attempt: number,
    status: "STARTED" | "SKIPPED",
    input: unknown
  ): number {
    const { changes, lastInsertRowid } = db
      .prepare(
        `INSERT INTO run_steps (run_id, seq, agent, attempt, status, input_json)
         SELECT id, (SELECT COALESCE(MAX(seq), 0) + 1 FROM run_steps WHERE run_id = @runId),
                @agent, @attempt, @status, @input
           FROM review_runs WHERE id = @runId AND status = 'RUNNING'`
      )
      .run({ runId, agent, attempt, status, input: toJson(input) });
    if (changes === 0) refuseRunChange(runId, "RUN_NOT_RUNNING");
    return Number(lastInsertRowid);
  }

  /** STARTED -> SUCCEEDED | FAILED */
  function closeStep(
    stepId: number,
    status: "SUCCEEDED" | "FAILED",
    output: unknown,
    error: string | null,
    durationMs: number
  ): void {
    const { changes } = db
      .prepare(
        `UPDATE run_steps SET status = ?, output_json = ?, error = ?, duration_ms = ?
          WHERE id = ? AND status = 'STARTED'`
      )
      .run(status, toJson(output), error, durationMs, stepId);
    if (changes === 0) throw new ConflictError("STEP_NOT_STARTED", `Step ${stepId} is not STARTED`);
  }

  const steps = {
    start: (runId: string, agent: AgentName, attempt: number, input: unknown): number =>
      insertStep(runId, agent, attempt, "STARTED", input),
    skip: (runId: string, agent: AgentName): void => {
      insertStep(runId, agent, 0, "SKIPPED", undefined);
    },
    succeed: (stepId: number, output: unknown, durationMs: number): void =>
      closeStep(stepId, "SUCCEEDED", output, null, durationMs),
    fail: (stepId: number, error: string, durationMs: number): void =>
      closeStep(stepId, "FAILED", undefined, error, durationMs)
  };

  const actions = {
    insert(action: NewCaseAction): void {
      db.prepare(
        `INSERT INTO case_actions (case_id, run_id, decision, actor, policy_level, reason)
         VALUES (@caseId, @runId, @decision, @actor, @policyLevel, @reason)`
      ).run({ ...action, reason: action.reason ?? null });
    },

    /** Oldest first. */
    listByCase(caseId: string): CaseAction[] {
      return db
        .prepare(
          `SELECT id, case_id AS caseId, run_id AS runId, decision, actor,
                  policy_level AS policyLevel, reason, created_at AS createdAt
             FROM case_actions WHERE case_id = ? ORDER BY created_at, id`
        )
        .all(caseId)
        .map((row) => CaseAction.parse(withoutNulls(row)));
    }
  };

  /** Runs fn atomically; a thrown error rolls every write back. */
  const transaction = <T>(fn: () => T): T => db.transaction(fn)();

  return { cases, runs, steps, actions, transaction };
}

export type Repositories = ReturnType<typeof createRepositories>;
