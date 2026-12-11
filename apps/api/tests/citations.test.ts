import { describe, expect, it } from "vitest";
import { makeSnippet, parseReply } from "../src/services/citations.ts";

describe("parseReply", () => {
  it("keeps valid citations", () => {
    expect(parseReply("Leave is 25 days [2].", 6)).toEqual({ found: true, answer: "Leave is 25 days [2].", refs: [2] });
  });

  it("treats exactly NOT_FOUND (after trimming) as not found", () => {
    expect(parseReply("  NOT_FOUND \n", 6)).toEqual({ found: false });
  });

  it("does not treat a reply that merely mentions NOT_FOUND as not found", () => {
    const parsed = parseReply("The code NOT_FOUND means the file is missing [1].", 6);
    expect(parsed.found).toBe(true);
  });

  it("drops invented citation numbers from the text", () => {
    expect(parseReply("Revenue was 4.2m [1] and costs 3m [9].", 6)).toEqual({
      found: true,
      answer: "Revenue was 4.2m [1] and costs 3m.",
      refs: [1],
    });
  });

  it("splits grouped citations and removes invalid ones inside them", () => {
    expect(parseReply("Both regions grew [3, 1, 7].", 6)).toEqual({ found: true, answer: "Both regions grew [3][1].", refs: [1, 3] });
  });

  it("treats an answer with no valid citation as not found", () => {
    expect(parseReply("The answer is 42.", 6)).toEqual({ found: false });
    expect(parseReply("The answer is 42 [0] [7].", 6)).toEqual({ found: false });
  });
});

describe("makeSnippet", () => {
  it("returns short content unchanged", () => {
    expect(makeSnippet("Annual leave is 25 days.", "annual leave")).toBe("Annual leave is 25 days.");
  });

  it("centres on the part that matches the question", () => {
    const content = `${"filler text about nothing in particular. ".repeat(20)}Parental leave is 16 weeks at full pay. ${"more filler words here. ".repeat(20)}`;
    const snippet = makeSnippet(content, "How long is parental leave?");
    expect(snippet).toContain("Parental leave is 16 weeks");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(202);
  });
});
