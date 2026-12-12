import { describe, expect, it } from "vitest";
import { cleanTheme } from "../src/server/pipeline/build.js";

describe("cleanTheme", () => {
  it("lowercases a capitalised first word so the headline reads as one sentence", () => {
    expect(cleanTheme("Quiet, focused first shipping")).toBe("quiet, focused first shipping");
  });
  it("drops a repeated lead-in and a full stop", () => {
    expect(cleanTheme("A year of Starting more than you finished.")).toBe("starting more than you finished");
  });
  it("keeps names and acronyms", () => {
    expect(cleanTheme("Cardano and late nights", '[{"title":"Most of your chats were about Cardano"}]')).toBe("Cardano and late nights");
    expect(cleanTheme("MVP after MVP")).toBe("MVP after MVP");
    expect(cleanTheme("shipping in public")).toBe("shipping in public");
  });
});
