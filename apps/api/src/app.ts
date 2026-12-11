import express, { type NextFunction, type Request, type Response } from "express";
import { pool } from "./db/pool.ts";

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

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Last-resort error handler: log the details, never send them to the client.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  });

  return app;
}
