import { AgentFinding, IdentityInput, type AgentManifest, type Check } from "@onboarding/shared";
import { AGENT_TIMEOUT_MS, type Agent } from "./agent";
import { check, DOCUMENT_LABEL, isoDay, toFinding } from "./checks";

const ADULT_AGE = 18;

/** Case, punctuation and spacing differences are not a mismatch. */
const normaliseName = (value: string): string =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, " ")
    .trim();
const normalisePostcode = (value: string): string => value.replace(/[\s-]/g, "").toUpperCase();
/** Blank never matches, not even another blank. */
const same = (a: string, b: string): boolean => a !== "" && a === b;

/** Whole years from an ISO date of birth to an ISO day. */
const ageOn = (day: string, dateOfBirth: string): number =>
  Number(day.slice(0, 4)) - Number(dateOfBirth.slice(0, 4)) - (day.slice(5) < dateOfBirth.slice(5) ? 1 : 0);

export const identityManifest: AgentManifest = {
  name: "IDENTITY",
  goal: "Check name, date of birth, age and postcode match across profile and documents",
  reads: Object.keys(IdentityInput.shape),
  output: "AgentFinding",
  role: "Flags identity mismatches"
};

export const identityAgent: Agent<IdentityInput, AgentFinding> = {
  manifest: identityManifest,
  timeoutMs: AGENT_TIMEOUT_MS,
  inputSchema: IdentityInput,
  outputSchema: AgentFinding,

  async run({ profile, identity, address, documents }, ctx) {
    const age = check({
      code: "IDENTITY_UNDERAGE",
      severity: "HIGH",
      passed: ageOn(isoDay(ctx.now()), identity.dateOfBirth) >= ADULT_AGE,
      pass: "Customer is 18 or older.",
      fail: "Customer is under 18.",
      evidence: ["identity.dateOfBirth"]
    });

    const matches = documents.flatMap((doc, index): Check[] => {
      const label = DOCUMENT_LABEL[doc.type];
      const field = (name: string) => `documents[${index}].${name}`;

      const checks = [
        check({
          code: "IDENTITY_NAME_MISMATCH",
          severity: "HIGH",
          passed: same(normaliseName(doc.nameOnDocument), normaliseName(profile.fullName)),
          pass: `${label} name matches the profile.`,
          fail: `${label} name does not match the profile.`,
          evidence: [field("nameOnDocument"), "profile.fullName"]
        })
      ];

      // An ID proof must state a date of birth. Other documents are checked only when they do.
      if (doc.dobOnDocument !== undefined || doc.type === "ID_PROOF") {
        const missing = doc.dobOnDocument === undefined;
        checks.push(
          check({
            code: missing ? "IDENTITY_DOB_MISSING" : "IDENTITY_DOB_MISMATCH",
            severity: "HIGH",
            passed: doc.dobOnDocument === identity.dateOfBirth,
            pass: `${label} date of birth matches.`,
            fail: missing ? `${label} has no date of birth.` : `${label} date of birth does not match.`,
            evidence: [field("dobOnDocument"), "identity.dateOfBirth"]
          })
        );
      }

      // Same rule for the postcode on an address proof.
      if (doc.postcodeOnDocument !== undefined || doc.type === "ADDRESS_PROOF") {
        const missing = doc.postcodeOnDocument === undefined;
        checks.push(
          check({
            code: missing ? "IDENTITY_POSTCODE_MISSING" : "IDENTITY_POSTCODE_MISMATCH",
            severity: "HIGH",
            passed: same(normalisePostcode(doc.postcodeOnDocument ?? ""), normalisePostcode(address.postcode)),
            pass: `${label} postcode matches the address.`,
            fail: missing ? `${label} has no postcode.` : `${label} postcode does not match the address.`,
            evidence: [field("postcodeOnDocument"), "address.postcode"]
          })
        );
      }

      return checks;
    });

    return toFinding("IDENTITY", [age, ...matches]);
  }
};
