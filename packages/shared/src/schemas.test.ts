import { expect, test } from "vitest";
import { AgentInputs, DecisionRequest, OnboardingCase } from "./index";

const sample = OnboardingCase.parse({
  id: "case-test",
  customerType: "INDIVIDUAL",
  profile: { fullName: "Test Person", email: "test@example.com" },
  identity: { dateOfBirth: "1990-01-31", nationality: "IN" },
  address: { line1: "1 Test Road", city: "Pune", postcode: "411001", country: "IN" },
  employment: {},
  documents: [],
  riskIndicators: { isPep: false, sanctionsHit: false, country: "IN", expectedMonthlyVolume: 0 },
  simulateFailure: "IDENTITY"
});

test("each agent input keeps only the fields the agent reads", () => {
  expect(Object.keys(AgentInputs.RISK.parse(sample)).sort()).toEqual(["employment", "riskIndicators"]);
  expect(Object.keys(AgentInputs.DOCUMENT.parse(sample)).sort()).toEqual(["customerType", "documents"]);
  expect(Object.keys(AgentInputs.IDENTITY.parse(sample)).sort()).toEqual(["address", "documents", "identity", "profile"]);
});

test("an impossible date is rejected", () => {
  const bad = { ...sample, identity: { ...sample.identity, dateOfBirth: "1990-02-30" } };
  expect(OnboardingCase.safeParse(bad).success).toBe(false);
});

test("an override needs a non-blank reason", () => {
  const request = { action: "OVERRIDE", decision: "REJECT", reason: "   " };
  expect(DecisionRequest.safeParse(request).success).toBe(false);
});
