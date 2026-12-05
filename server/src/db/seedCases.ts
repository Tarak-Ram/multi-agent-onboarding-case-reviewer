// Synthetic data only. No real people, companies or countries on a risk list.
import type { OnboardingCase } from "@onboarding/shared";

const ASHA: OnboardingCase = {
  id: "case-asha-verma",
  customerType: "INDIVIDUAL",
  profile: { fullName: "Asha Verma", email: "asha.verma@example.com" },
  identity: { dateOfBirth: "1991-04-12", nationality: "IN" },
  address: { line1: "14 Sample Street", city: "Pune", postcode: "411001", country: "IN" },
  employment: { employer: "Example Software Ltd", annualIncome: 1_800_000, industry: "Software" },
  documents: [
    { type: "ID_PROOF", nameOnDocument: "Asha Verma", dobOnDocument: "1991-04-12", expiresOn: "2034-06-30" },
    { type: "ADDRESS_PROOF", nameOnDocument: "Asha Verma", postcodeOnDocument: "411001" },
    { type: "INCOME_PROOF", nameOnDocument: "Asha Verma" }
  ],
  riskIndicators: { isPep: false, sanctionsHit: false, country: "IN", expectedMonthlyVolume: 60_000 }
};

/** Address proof is missing, and the ID document shows a different postcode. */
const KIRAN: OnboardingCase = {
  id: "case-kiran-rao",
  customerType: "INDIVIDUAL",
  profile: { fullName: "Kiran Rao", email: "kiran.rao@example.com" },
  identity: { dateOfBirth: "1988-09-03", nationality: "IN" },
  address: { line1: "7 Placeholder Road", city: "Bengaluru", postcode: "560001", country: "IN" },
  employment: { employer: "Example Retail Ltd", annualIncome: 1_200_000, industry: "Retail" },
  documents: [
    {
      type: "ID_PROOF",
      nameOnDocument: "Kiran Rao",
      dobOnDocument: "1988-09-03",
      postcodeOnDocument: "560095",
      expiresOn: "2033-01-15"
    },
    { type: "INCOME_PROOF", nameOnDocument: "Kiran Rao" }
  ],
  riskIndicators: { isPep: false, sanctionsHit: false, country: "IN", expectedMonthlyVolume: 45_000 }
};

/**
 * Sanctions hit (a director) in a high-risk country. "XZ" is a user-assigned ISO code,
 * so no real country is labelled. The date of birth is the director's.
 */
const NIMBUS: OnboardingCase = {
  id: "case-nimbus-traders",
  customerType: "COMPANY",
  profile: { fullName: "Nimbus Traders Pvt Ltd", email: "accounts@nimbus-traders.example.com" },
  identity: { dateOfBirth: "1975-11-21", nationality: "XZ" },
  address: { line1: "Unit 3 Fictional Park", city: "Testville", postcode: "XZ-1000", country: "XZ" },
  employment: { companyName: "Nimbus Traders Pvt Ltd", industry: "Precious metals trading" },
  documents: [
    { type: "ID_PROOF", nameOnDocument: "Nimbus Traders Pvt Ltd", expiresOn: "2031-08-31" },
    { type: "ADDRESS_PROOF", nameOnDocument: "Nimbus Traders Pvt Ltd", postcodeOnDocument: "XZ-1000" },
    { type: "COMPANY_REGISTRATION", nameOnDocument: "Nimbus Traders Pvt Ltd" }
  ],
  riskIndicators: { isPep: false, sanctionsHit: true, country: "XZ", expectedMonthlyVolume: 5_000_000 }
};

/** A clean case whose Identity agent fails on its first attempt. */
const RAVI: OnboardingCase = {
  id: "case-ravi-menon",
  customerType: "INDIVIDUAL",
  profile: { fullName: "Ravi Menon", email: "ravi.menon@example.com" },
  identity: { dateOfBirth: "1985-02-27", nationality: "IN" },
  address: { line1: "22 Demo Lane", city: "Kochi", postcode: "682001", country: "IN" },
  employment: { employer: "Example Logistics Ltd", annualIncome: 1_500_000, industry: "Logistics" },
  documents: [
    { type: "ID_PROOF", nameOnDocument: "Ravi Menon", dobOnDocument: "1985-02-27", expiresOn: "2032-12-31" },
    { type: "ADDRESS_PROOF", nameOnDocument: "Ravi Menon", postcodeOnDocument: "682001" },
    { type: "INCOME_PROOF", nameOnDocument: "Ravi Menon" }
  ],
  riskIndicators: { isPep: false, sanctionsHit: false, country: "IN", expectedMonthlyVolume: 50_000 },
  simulateFailure: "IDENTITY"
};

export const SEED_CASES: readonly OnboardingCase[] = [ASHA, KIRAN, NIMBUS, RAVI];
