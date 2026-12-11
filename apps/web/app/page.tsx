"use client";

import { useEffect, useState } from "react";

type Status = "checking" | "ok" | "down";

// Placeholder home page for the scaffold step: shows whether the API and database are reachable.
export default function Home() {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => setStatus(res.ok ? "ok" : "down"))
      .catch(() => setStatus("down"));
  }, []);

  const label = { checking: "Checking…", ok: "API and database are up", down: "API or database is down" }[status];
  const color = { checking: "bg-gray-400", ok: "bg-green-500", down: "bg-red-500" }[status];

  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-3xl font-semibold">DocChat</h1>
      <p className="mt-2 text-gray-600">Ask questions about your own documents.</p>
      <p className="mt-8 flex items-center gap-2 text-sm">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} />
        {label}
      </p>
    </main>
  );
}
