import {
  AgentFinding,
  AgentInputs,
  AgentManifest,
  AgentName,
  Recommendation,
  type DocumentInfo,
  type OnboardingCase
} from "@onboarding/shared";
import { expect, test } from "vitest";
import { documentAgent } from "../agents/documentAgent";
import { identityAgent } from "../agents/identityAgent";
import { recommendationAgent } from "../agents/recommendationAgent";
import { riskAgent } from "../agents/riskAgent";
import { SEED_CASES } from "../db/seedCases";
import { context, findingsFor, recommend, seedCase } from "./helpers";

const ASHA = "case-asha-verma";

const failedChecks = async (c: OnboardingCase) =>
  Object.values(await findingsFor(c)).flatMap((f) => f.checks.filter((check) => !check.passed));
const failedCodes = async (c: OnboardingCase) => (await failedChecks(c)).map((check) => check.code);

/** Asha's case with one document changed. */
function withDocument(type: DocumentInfo["type"], change: Partial<DocumentInfo>): OnboardingCase {
  const c = seedCase(ASHA);
  c.documents = c.documents.map((doc) => (doc.type === type ? { ...doc, ...change } : doc));
  return c;
}

test("every agent exports a valid manifest that lists exactly what it reads", () => {
  const agents = [riskAgent, documentAgent, identityAgent, recommendationAgent];
  expect(agents.map((agent) => agent.manifest.name)).toEqual(AgentName.options);
  for (const { manifest } of agents) {
    expect(AgentManifest.parse(manifest).reads).toEqual(Object.keys(AgentInputs[manifest.name].shape));
  }
});

test("every seed case gives output that passes the shared schemas", async () => {
  for (const { id } of SEED_CASES) {
    for (const finding of Object.values(await findingsFor(seedCase(id)))) {
      expect(AgentFinding.safeParse(finding).success).toBe(true);
    }
    expect(Recommendation.safeParse(await recommend(seedCase(id))).success).toBe(true);
  }
});

test.each([
  ["no signal", {}, {}, "PASS", 0],
  ["a cash-intensive business", {}, { industry: "Casino" }, "WARN", 25],
  ["two MEDIUM signals", { expectedMonthlyVolume: 1_000_000 }, { industry: "Casino" }, "WARN", 50],
  ["a PEP", { isPep: true }, {}, "FAIL", 40],
  ["a high-risk country", { country: "XZ" }, {}, "FAIL", 40],
  ["a sanctions hit", { sanctionsHit: true }, {}, "FAIL", 100],
  ["every signal, capped", { sanctionsHit: true, isPep: true, country: "XZ" }, { industry: "Casino" }, "FAIL", 100]
])("risk: %s", async (_name, indicators, employment, status, score) => {
  const c = seedCase(ASHA);
  const finding = await riskAgent.run(
    { riskIndicators: { ...c.riskIndicators, ...indicators }, employment: { ...c.employment, ...employment } },
    context()
  );
  expect(finding).toMatchObject({ status, score });
});

test.each([
  [300_000, 1_800_000, true],
  [300_001, 1_800_000, false],
  [1, undefined, false],
  [0, undefined, true]
])("risk: monthly volume %s against annual income %s passes: %s", async (volume, annualIncome, passes) => {
  const c = seedCase(ASHA);
  c.riskIndicators.expectedMonthlyVolume = volume;
  c.employment.annualIncome = annualIncome;
  expect((await failedCodes(c)).includes("RISK_VOLUME_ABOVE_INCOME")).toBe(!passes);
});

test.each([
  ["ID_PROOF", "expiresOn", "DOC_ID_PROOF_EXPIRY_MISSING"],
  ["ID_PROOF", "dobOnDocument", "IDENTITY_DOB_MISSING"],
  ["ADDRESS_PROOF", "postcodeOnDocument", "IDENTITY_POSTCODE_MISSING"]
] as const)("a missing field (%s without %s) is a failed HIGH check", async (type, field, code) => {
  const c = withDocument(type, { [field]: undefined });
  expect((await failedChecks(c)).map((check) => [check.code, check.severity])).toEqual([[code, "HIGH"]]);
  expect((await recommend(c)).decision).toBe("REFER");
});

test("a blank name on a document does not match", async () => {
  expect(await failedCodes(withDocument("INCOME_PROOF", { nameOnDocument: " " }))).toEqual(["IDENTITY_NAME_MISMATCH"]);
});

test("documents: each customer type has its required documents", async () => {
  expect(await failedCodes(seedCase("case-kiran-rao"))).toEqual([
    "DOC_ADDRESS_PROOF_MISSING",
    "IDENTITY_POSTCODE_MISMATCH"
  ]);
  const company = seedCase("case-nimbus-traders");
  company.documents = company.documents.filter((doc) => doc.type !== "COMPANY_REGISTRATION");
  expect(await failedCodes(company)).toContain("DOC_COMPANY_REGISTRATION_MISSING");
});

test("documents: valid on the expiry day, expired the day after", async () => {
  expect(await failedCodes(withDocument("ID_PROOF", { expiresOn: "2026-06-15" }))).toEqual([]);
  expect(await failedCodes(withDocument("ID_PROOF", { expiresOn: "2026-06-14" }))).toEqual(["DOC_ID_PROOF_EXPIRED"]);
});

test("identity: case, punctuation and spacing in a name are ignored", async () => {
  expect(await failedCodes(withDocument("ID_PROOF", { nameOnDocument: "  ASHA   verma. " }))).toEqual([]);
  expect(await failedCodes(withDocument("ID_PROOF", { nameOnDocument: "Asha Sharma" }))).toEqual([
    "IDENTITY_NAME_MISMATCH"
  ]);
});

test.each([
  ["2008-06-15", []],
  ["2008-06-16", ["IDENTITY_UNDERAGE"]]
])("identity: date of birth %s fails %j", async (dateOfBirth, codes) => {
  const c = withDocument("ID_PROOF", { dobOnDocument: dateOfBirth });
  c.identity.dateOfBirth = dateOfBirth;
  expect(await failedCodes(c)).toEqual(codes);
});
