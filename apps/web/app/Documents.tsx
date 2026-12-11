"use client";

import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";

export type DocumentInfo = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  summary: string | null;
  pageCount: number | null;
  emptyPages: number[];
  error: string | null;
  createdAt: string;
  /** When the current version was uploaded. */
  uploadedAt: string;
};

const MAX_BYTES = 20 * 1024 * 1024;
const POLL_MS = 2000;

// Upload box + list of the user's documents. Polls while any document is still processing.
export function Documents({ onChange }: { onChange?: (docs: DocumentInfo[]) => void }) {
  const [docs, setDocs] = useState<DocumentInfo[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/documents");
    if (!res.ok) throw new Error();
    const data: { documents: DocumentInfo[] } = await res.json();
    setDocs(data.documents);
    onChange?.(data.documents);
  }, [onChange]);

  useEffect(() => {
    load().catch(() => setError("Could not load your documents"));
  }, [load]);

  const anyProcessing = docs?.some((d) => d.status === "processing") ?? false;
  useEffect(() => {
    if (!anyProcessing) return;
    const timer = setInterval(() => load().catch(() => {}), POLL_MS);
    return () => clearInterval(timer);
  }, [anyProcessing, load]);

  async function remove(doc: DocumentInfo) {
    if (!window.confirm(`Delete "${doc.name}"? Its file, text and all versions are permanently deleted.`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/documents/${doc.id}`, { method: "DELETE" });
      // 404: already gone (e.g. deleted in another tab). Either way, refresh the list.
      if (!res.ok && res.status !== 404) {
        const data: { error?: string } = await res.json().catch(() => ({}));
        setError(data.error ?? "Delete failed");
      }
      await load();
    } catch {
      setError("Could not reach the server");
    }
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so choosing the same file again still fires onChange
    if (!file) return;
    setError(null);
    // Quick checks for a friendly message; the API enforces the same rules.
    if (file.size > MAX_BYTES) return setError("File is larger than 20 MB.");
    if (!/\.(pdf|txt|md)$/i.test(file.name)) return setError("Only PDF, .txt and .md files are supported.");

    // Same name = new version, and the API deletes the old one at once, so ask first.
    const existing = docs?.find((d) => d.name === file.name);
    if (
      existing &&
      !window.confirm(
        `"${existing.name}" already exists (version ${existing.version}). Upload this file as version ${existing.version + 1}? The current version will be deleted.`,
      )
    ) {
      return;
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/documents", { method: "POST", body: form });
      if (!res.ok) {
        const data: { error?: string } = await res.json().catch(() => ({}));
        setError(data.error ?? "Upload failed");
        return;
      }
      await load();
    } catch {
      setError("Could not reach the server");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="mt-10">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Your documents</h2>
        <button
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="rounded-md bg-gray-900 px-3 py-1.5 text-sm text-white hover:bg-gray-700 disabled:opacity-50"
        >
          {uploading ? "Uploading…" : "Upload document"}
        </button>
        <input ref={inputRef} type="file" accept=".pdf,.txt,.md" onChange={onFile} className="hidden" />
      </div>
      <p className="mt-1 text-xs text-gray-500">PDF, .txt or .md, up to 20 MB.</p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {docs === null ? (
        <p className="mt-6 text-sm text-gray-500">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="mt-6 text-sm text-gray-500">No documents yet. Upload one to start asking questions.</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {docs.map((doc) => (
            <DocumentItem key={doc.id} doc={doc} onDelete={() => remove(doc)} />
          ))}
        </ul>
      )}
    </section>
  );
}

const STATUS_STYLE = {
  processing: "bg-amber-100 text-amber-800",
  ready: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
} as const;

function DocumentItem({ doc, onDelete }: { doc: DocumentInfo; onDelete: () => void }) {
  const uploaded = new Date(doc.uploadedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <li className="rounded-lg border border-gray-200 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium" title={doc.name}>
            {doc.name}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">
            Version {doc.version} · uploaded {uploaded}
            {doc.pageCount !== null && ` · ${doc.pageCount} ${doc.pageCount === 1 ? "page" : "pages"}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[doc.status]}`}>
            {doc.status === "processing" ? "Processing…" : doc.status === "ready" ? "Ready" : "Failed"}
          </span>
          <button
            onClick={onDelete}
            aria-label={`Delete ${doc.name}`}
            className="rounded-md px-2 py-0.5 text-xs text-gray-500 hover:bg-red-50 hover:text-red-700"
          >
            Delete
          </button>
        </div>
      </div>

      {doc.status === "failed" && doc.error && <p className="mt-2 text-sm text-red-700">{doc.error}</p>}

      {doc.status === "ready" && doc.emptyPages.length > 0 && (
        <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {formatPages(doc.emptyPages)} {doc.emptyPages.length === 1 ? "has" : "have"} no readable text (probably
          scanned images), so {doc.emptyPages.length === 1 ? "it" : "they"} can&apos;t be searched.
        </p>
      )}

      {doc.summary && <p className="mt-2 whitespace-pre-line text-sm text-gray-700">{doc.summary}</p>}
    </li>
  );
}

// [1,2,3,7] → "Pages 1–3 and 7"
function formatPages(pages: number[]): string {
  const ranges: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]!;
    while (i + 1 < pages.length && pages[i + 1] === pages[i]! + 1) i++;
    ranges.push(start === pages[i] ? `${start}` : `${start}–${pages[i]}`);
  }
  const list = ranges.length > 1 ? `${ranges.slice(0, -1).join(", ")} and ${ranges.at(-1)}` : ranges[0];
  return `${pages.length === 1 ? "Page" : "Pages"} ${list}`;
}
