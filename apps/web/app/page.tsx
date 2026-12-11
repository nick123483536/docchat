"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Chat } from "./Chat";
import { DeleteAccount } from "./DeleteAccount";
import { type DocumentInfo, Documents } from "./Documents";

type User = { id: string; email: string };

// Home page: who is logged in, their documents, and the question box.
// The real access check is in the API (every route needs a valid session cookie);
// this redirect is just so logged-out users land on the login page.
export default function Home() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasReadyDocuments, setHasReadyDocuments] = useState(false);
  const [documentIds, setDocumentIds] = useState<Set<string> | null>(null);
  const onDocumentsChange = useCallback((docs: DocumentInfo[]) => {
    setHasReadyDocuments(docs.some((d) => d.status === "ready"));
    // Keep the same Set object while the ids are unchanged (polling), so Chat's effect doesn't re-run.
    setDocumentIds((prev) =>
      prev && prev.size === docs.length && docs.every((d) => prev.has(d.id)) ? prev : new Set(docs.map((d) => d.id)),
    );
  }, []);

  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        if (!res.ok) throw new Error();
        const data: { user: User } = await res.json();
        setUser(data.user);
      })
      .catch(() => setError("Could not reach the server"));
  }, [router]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (error) return <main className="mx-auto max-w-xl px-6 py-24 text-red-600">{error}</main>;
  if (!user) return <main className="mx-auto max-w-xl px-6 py-24 text-gray-500">Loading…</main>;

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">DocChat</h1>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-gray-600">{user.email}</span>
          <button onClick={logout} className="rounded-md border border-gray-300 px-3 py-1 hover:bg-gray-50">
            Log out
          </button>
        </div>
      </header>
      <p className="mt-2 text-gray-600">Ask questions about your own documents.</p>
      <Documents onChange={onDocumentsChange} />
      <Chat hasReadyDocuments={hasReadyDocuments} documentIds={documentIds} />
      <DeleteAccount onDeleted={() => router.replace("/signup")} />
    </main>
  );
}
