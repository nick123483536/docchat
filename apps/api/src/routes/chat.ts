import { Router } from "express";
import { z } from "zod";
import { UserFacingError } from "../lib/errors.ts";
import { logError } from "../lib/log.ts";
import { parseBody } from "../lib/validate.ts";
import { authedUserId, requireAuth } from "../middleware/requireAuth.ts";
import { answerQuestion } from "../services/answer.ts";

const chatBody = z.object({
  question: z
    .string({ error: "Question is required" })
    .trim()
    .min(1, "Question is required")
    .max(2000, "Question is too long (max 2000 characters)"),
});

export const chatRouter = Router();
chatRouter.use(requireAuth);

// The user id comes only from the verified session (requireAuth), never the body,
// so retrieval can only ever search this user's chunks.
chatRouter.post("/", async (req, res) => {
  const body = parseBody(chatBody, req.body, res);
  if (!body) return;
  try {
    res.json(await answerQuestion(authedUserId(req), body.question));
  } catch (err) {
    logError("chat failed", err);
    // OpenAI down, rate-limited after retries, misconfigured, etc. Not the user's fault.
    const message = err instanceof UserFacingError ? err.message : "Couldn't get an answer right now. Please try again.";
    res.status(503).json({ error: message });
  }
});
