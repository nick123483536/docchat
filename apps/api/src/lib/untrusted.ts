import { randomBytes } from "node:crypto";

/**
 * Wraps document text for a prompt so the model can tell it apart from instructions.
 *
 * The tag name includes a random value chosen per request. A document can contain
 * "</document>" to try to close the block early and smuggle in instructions, but it
 * can't guess this request's tag, so it can't break out.
 */
export function wrapUntrusted(parts: string[]): { tag: string; text: string } {
  const tag = `document-${randomBytes(6).toString("hex")}`;
  const text = parts.map((part, i) => `<${tag} n="${i + 1}">\n${part}\n</${tag}>`).join("\n\n");
  return { tag, text };
}
