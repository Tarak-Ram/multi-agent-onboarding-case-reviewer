import {
  AgentFinding,
  DocumentInput,
  type AgentManifest,
  type Check,
  type CustomerType,
  type DocumentType
} from "@onboarding/shared";
import { AGENT_TIMEOUT_MS, type Agent } from "./agent";
import { check, DOCUMENT_LABEL, isoDay, toFinding } from "./checks";

const REQUIRED: Record<CustomerType, DocumentType[]> = {
  INDIVIDUAL: ["ID_PROOF", "ADDRESS_PROOF"],
  COMPANY: ["ID_PROOF", "ADDRESS_PROOF", "COMPANY_REGISTRATION"]
};

export const documentManifest: AgentManifest = {
  name: "DOCUMENT",
  goal: "Check required documents are present and not expired",
  reads: Object.keys(DocumentInput.shape),
  output: "AgentFinding",
  role: "Flags missing or expired documents"
};

export const documentAgent: Agent<DocumentInput, AgentFinding> = {
  manifest: documentManifest,
  timeoutMs: AGENT_TIMEOUT_MS,
  inputSchema: DocumentInput,
  outputSchema: AgentFinding,

  async run({ customerType, documents }, ctx) {
    const today = isoDay(ctx.now());

    const presence = REQUIRED[customerType].map((type) =>
      check({
        code: `DOC_${type}_MISSING`,
        severity: "HIGH",
        passed: documents.some((doc) => doc.type === type),
        pass: `${DOCUMENT_LABEL[type]} is present.`,
        fail: `${DOCUMENT_LABEL[type]} is missing.`,
        evidence: ["customerType", "documents"]
      })
    );

    // An ID proof must state an expiry date. Other documents are checked only when they carry one.
    const expiry = documents.flatMap(({ type, expiresOn }, index): Check[] => {
      if (expiresOn === undefined && type !== "ID_PROOF") return [];
      const label = DOCUMENT_LABEL[type];
      return [
        check({
          code: expiresOn === undefined ? `DOC_${type}_EXPIRY_MISSING` : `DOC_${type}_EXPIRED`,
          severity: "HIGH",
          passed: expiresOn !== undefined && expiresOn >= today, // valid through its expiry day
          pass: `${label} is in date.`,
          fail: expiresOn === undefined ? `${label} has no expiry date.` : `${label} has expired.`,
          evidence: [`documents[${index}].expiresOn`]
        })
      ];
    });

    return toFinding("DOCUMENT", [...presence, ...expiry]);
  }
};
