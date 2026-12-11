// The one place that talks to a chat model. To switch provider, change this file only:
// the rest of the app calls complete() with a system prompt and a user message.
import { z } from "zod";
import { config } from "../config.ts";
import { postOpenAI } from "./openai.ts";

const TIMEOUT_MS = 90_000;

const chatResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
});

export type CompletionRequest = {
  system: string;
  user: string;
  maxTokens: number;
};

export async function complete({ system, user, maxTokens }: CompletionRequest): Promise<string> {
  const json = await postOpenAI(
    "/chat/completions",
    {
      model: config.llmModel,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      // max_completion_tokens (not the older max_tokens) works for every current OpenAI chat model.
      max_completion_tokens: maxTokens,
    },
    TIMEOUT_MS,
  );
  return (chatResponse.parse(json).choices[0]!.message.content ?? "").trim();
}
