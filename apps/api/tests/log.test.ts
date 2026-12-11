// Logs must never hold document text, questions or summaries: deleted content
// would survive there. describeError keeps only the error class, code and stack frames.
import { describe, expect, it } from "vitest";
import { OpenAIError, UserFacingError } from "../src/lib/errors.ts";
import { describeError } from "../src/lib/log.ts";

const SECRET = "salary of Jane Doe is 123,456";

describe("describeError", () => {
  it("drops the message of unknown errors, keeping class and stack frames", () => {
    const out = describeError(new TypeError(`bad value: ${SECRET}\nsecond line ${SECRET}`));
    expect(out).not.toContain("Jane");
    expect(out.startsWith("TypeError")).toBe(true);
    expect(out).toContain("    at ");
  });

  it("drops Postgres error details but keeps the code", () => {
    const err = Object.assign(new Error(`duplicate key value`), {
      code: "23505",
      detail: `Key (name)=(${SECRET}) already exists.`,
    });
    const out = describeError(err);
    expect(out).toContain("code=23505");
    expect(out).not.toContain("Jane");
    expect(out).not.toContain("duplicate key");
  });

  it("keeps the fixed messages of our own errors", () => {
    expect(describeError(new OpenAIError("/embeddings", 400, "invalid_request_error"))).toContain(
      "OpenAI /embeddings returned 400 (invalid_request_error)",
    );
    expect(describeError(new UserFacingError("This file has no text."))).toContain("This file has no text.");
  });

  it("handles non-Error values without printing them", () => {
    expect(describeError(SECRET)).toBe("non-Error thrown (string)");
  });
});
