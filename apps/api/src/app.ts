import express, { type NextFunction, type Request, type Response } from "express";
import { pool } from "./db/pool.ts";
import { logError } from "./lib/log.ts";
import { authRouter } from "./routes/auth.ts";
import { chatRouter } from "./routes/chat.ts";
import { documentsRouter } from "./routes/documents.ts";

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ ok: true, db: true });
    } catch {
      res.status(503).json({ ok: false, db: false });
    }
  });

  app.use("/auth", authRouter);
  app.use("/documents", documentsRouter);
  app.use("/chat", chatRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Last-resort error handler: log the details, never send them to the client.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    // express.json() rejects malformed or oversized bodies with a status we can pass on.
    if (typeof err === "object" && err !== null && "type" in err) {
      if (err.type === "entity.parse.failed") {
        res.status(400).json({ error: "Request body is not valid JSON" });
        return;
      }
      if (err.type === "entity.too.large") {
        res.status(413).json({ error: "Request body is too large" });
        return;
      }
    }
    logError(`${req.method} ${req.path} failed`, err);
    res.status(500).json({ error: "Something went wrong" });
  });

  return app;
}
