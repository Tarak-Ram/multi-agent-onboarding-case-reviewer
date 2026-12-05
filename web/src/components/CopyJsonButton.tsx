import { useState } from "react";

export function CopyJsonButton({ value }: { value: unknown }) {
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
      setMessage("Copied");
    } catch {
      setMessage("Could not copy");
    }
  }

  return (
    <p>
      <button type="button" onClick={copy}>
        Copy JSON
      </button>{" "}
      <span role="status">{message}</span>
    </p>
  );
}
