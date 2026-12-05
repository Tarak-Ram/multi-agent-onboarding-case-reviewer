import { Fragment, type ReactNode } from "react";

/** A titled list of label and value pairs. */
export function Fields({ title, values }: { title: string; values: Record<string, ReactNode> }) {
  return (
    <>
      <h3>{title}</h3>
      <dl>
        {Object.entries(values).map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value ?? "Not provided"}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
}
