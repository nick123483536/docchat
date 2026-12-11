"use client";

import { type FormEvent, useState } from "react";

// "Danger zone" at the bottom of the page. Deleting the account removes every
// document, version, chunk and file; the API asks for the password again.
export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.status === 204) return onDeleted();
      const data: { error?: string } = await res.json().catch(() => ({}));
      setError(data.error ?? "Could not delete the account");
    } catch {
      setError("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-16 border-t border-gray-200 pt-6">
      {!open ? (
        <button onClick={() => setOpen(true)} className="text-sm text-red-700 hover:underline">
          Delete account…
        </button>
      ) : (
        <form onSubmit={submit} className="rounded-lg border border-red-200 bg-red-50 p-4">
          <h2 className="font-medium text-red-900">Delete your account</h2>
          <p className="mt-1 text-sm text-red-900">
            This permanently deletes your account and all your documents, versions and files. It can&apos;t be undone.
          </p>
          <label className="mt-3 block text-sm text-red-900">
            Enter your password to confirm
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="mt-1 block w-full rounded-md border border-red-300 bg-white px-3 py-2 focus:border-red-700 focus:outline-none"
            />
          </label>
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              disabled={busy || !password}
              className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white hover:bg-red-800 disabled:opacity-50"
            >
              {busy ? "Deleting…" : "Delete everything"}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setPassword("");
                setError(null);
              }}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
