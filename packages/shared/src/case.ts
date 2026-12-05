import { z } from "zod";
import { SpecialistName } from "./names";

export const CustomerType = z.enum(["INDIVIDUAL", "COMPANY"]);
export type CustomerType = z.infer<typeof CustomerType>;

export const DocumentType = z.enum(["ID_PROOF", "ADDRESS_PROOF", "INCOME_PROOF", "COMPANY_REGISTRATION"]);
export type DocumentType = z.infer<typeof DocumentType>;

export const DocumentInfo = z.object({
  type: DocumentType,
  nameOnDocument: z.string(),
  dobOnDocument: z.iso.date().optional(),
  postcodeOnDocument: z.string().optional(),
  expiresOn: z.iso.date().optional()
});
export type DocumentInfo = z.infer<typeof DocumentInfo>;

export const OnboardingCase = z.object({
  id: z.string(),
  customerType: CustomerType,
  profile: z.object({ fullName: z.string().min(1), email: z.email() }),
  identity: z.object({ dateOfBirth: z.iso.date(), nationality: z.string() }),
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
  simulateFailure: SpecialistName.optional() // demo only
});
export type OnboardingCase = z.infer<typeof OnboardingCase>;
