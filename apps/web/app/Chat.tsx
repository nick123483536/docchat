"use client";

import { type FormEvent, type ReactNode, useState } from "react";

type Citation = { ref: number; documentId: string; name: string; version: number; page: number; snippet: string };
type ChatResponse = { answer: string; citations: Citation[]; found: boolean };
type Exchange = { id: number; question: string; result?: ChatResponse; error?: string };

// Each question is answered on its own: no memory of earlier questions (out of scope for v1).
// The list below is just this session's history, kept in the browser.
export function Chat({ hasReadyDocuments }: { hasReadyDocuments: boolean }) {
  const [question, setQuestion] = useState("");
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    const id = Date.now();
    setExchanges((prev) => [{ id, question: q }, ...prev]);
    setQuestion("");
    setBusy(true);
    const update = (patch: Partial<Exchange>) =>
      setExchanges((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data: ChatResponse & { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) update({ error: data.error ?? "Something went wrong" });
      else update({ result: data });
    } catch {
      update({ error: "Could not reach the server" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-12">
      <h2 className="text-lg font-semibold">Ask a question</h2>
      <form onSubmit={ask} className="mt-3 flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={2000}
          placeholder={hasReadyDocuments ? "e.g. What is the notice period?" : "Upload a document first"}
          disabled={!hasReadyDocuments}
          className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-2 focus:border-gray-900 focus:outline-none disabled:bg-gray-50"
        />
        <button
          type="submit"
          disabled={busy || !question.trim() || !hasReadyDocuments}
          className="rounded-md bg-gray-900 px-4 py-2 text-white hover:bg-gray-700 disabled:opacity-50"
        >
          {busy ? "Asking…" : "Ask"}
        </button>
      </form>
      <p className="mt-1 text-xs text-gray-500">Answers come only from your documents, with sources.</p>

      <ul className="mt-6 space-y-6">
        {exchanges.map((x) => (
          <li key={x.id}>
            <p className="font-medium">{x.question}</p>
            {x.error ? (
              <p className="mt-2 text-sm text-red-600">{x.error}</p>
            ) : !x.result ? (
              <p className="mt-2 text-sm text-gray-500">Searching your documents…</p>
            ) : !x.result.found ? (
              <p className="mt-2 rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700">{x.result.answer}</p>
            ) : (
              <Answer result={x.result} exchangeId={x.id} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Answer({ result, exchangeId }: { result: ChatResponse; exchangeId: number }) {
  const anchor = (ref: number) => `cite-${exchangeId}-${ref}`;
  return (
    <div className="mt-2">
      <p className="whitespace-pre-line text-gray-800">{withRefLinks(result.answer, anchor)}</p>
      <ol className="mt-3 space-y-2 border-l-2 border-gray-200 pl-3">
        {result.citations.map((c) => (
          <li key={c.ref} id={anchor(c.ref)} className="text-sm">
            <span className="font-medium text-gray-900">[{c.ref}]</span>{" "}
            <span className="text-gray-900">{c.name}</span>
            <span className="text-gray-500">
              {" "}
              · v{c.version} · page {c.page}
            </span>
            <p className="mt-0.5 text-gray-600">“{c.snippet}”</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

// Turns each [n] in the answer into a small link to its citation below.
function withRefLinks(text: string, anchor: (ref: number) => string): ReactNode[] {
  return text.split(/(\[\d+\])/g).map((part, i) => {
    const m = /^\[(\d+)\]$/.exec(part);
    if (!m) return part;
    const ref = Number(m[1]);
    return (
      <a key={i} href={`#${anchor(ref)}`} className="text-xs font-medium text-blue-700 align-super hover:underline">
        [{ref}]
      </a>
    );
  });
}
