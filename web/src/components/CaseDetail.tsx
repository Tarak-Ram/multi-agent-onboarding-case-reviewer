import type { CaseDetail as CaseData, CaseStatus } from "@onboarding/shared";
import { Fields } from "./Fields";

const yesNo = (value: boolean) => (value ? "Yes" : "No");

export function CaseDetail({ data, status }: { data: CaseData; status: CaseStatus }) {
  const { customerType, profile, identity, address, employment, documents, riskIndicators } = data;
  const isCompany = customerType === "COMPANY";

  return (
    <>
      <h2>{profile.fullName}</h2>
      <p>
        {customerType} · {status}
      </p>
      <Fields title="Profile" values={{ "Full name": profile.fullName, Email: profile.email }} />
      <Fields title="Identity" values={{ "Date of birth": identity.dateOfBirth, Nationality: identity.nationality }} />
      <Fields
        title="Address"
        values={{ Street: address.line1, City: address.city, Postcode: address.postcode, Country: address.country }}
      />
      <Fields
        title={isCompany ? "Company" : "Employment"}
        values={{
          ...(isCompany ? { "Company name": employment.companyName } : { Employer: employment.employer }),
          "Annual income": employment.annualIncome?.toLocaleString("en-US"),
          Industry: employment.industry
        }}
      />

      <h3>Documents</h3>
      {documents.length === 0 ? (
        <p>No documents.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>Name</th>
              <th>Date of birth</th>
              <th>Postcode</th>
              <th>Expires</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((doc, index) => (
              <tr key={index}>
                <td>{doc.type}</td>
                <td>{doc.nameOnDocument}</td>
                <td>{doc.dobOnDocument ?? "-"}</td>
                <td>{doc.postcodeOnDocument ?? "-"}</td>
                <td>{doc.expiresOn ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Fields
        title="Risk indicators"
        values={{
          "Politically exposed": yesNo(riskIndicators.isPep),
          "Sanctions hit": yesNo(riskIndicators.sanctionsHit),
          Country: riskIndicators.country,
          "Expected monthly volume": riskIndicators.expectedMonthlyVolume.toLocaleString("en-US")
        }}
      />
    </>
  );
}
