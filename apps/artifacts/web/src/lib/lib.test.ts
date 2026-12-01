import { describe, expect, it } from "vitest";

import { accessOf, levelFor } from "../components/ShareDialog";
import { route } from "./api";
import { lineDiff } from "./diff";
import { ago, initials } from "./format";
import { parse } from "./router";

describe("routes", () => {
  it("reads the app's pages from the path", () => {
    expect(parse("/")).toEqual({ name: "list" });
    expect(parse("/a/aabcdefghij0123456789k")).toEqual({ name: "artifact", id: "aabcdefghij0123456789k" });
    expect(parse("/p/aabcdefghij0123456789k/")).toEqual({ name: "bare", id: "aabcdefghij0123456789k" });
    expect(parse("/auth/error", "?reason=expired")).toEqual({ name: "auth", reason: "expired" });
    expect(parse("/a/not-an-id")).toEqual({ name: "missing" });
    expect(parse("/a/A0000000000000000000000")).toEqual({ name: "missing" });
  });
  it("fills route templates and escapes what goes in", () => {
    expect(route("/v1/artifacts/:id/members/:memberId", { id: "a1", memberId: "x/y" })).toBe("/v1/artifacts/a1/members/x%2Fy");
  });
});

describe("general access", () => {
  it("is restricted unless it's a link or public", () => {
    expect(accessOf({ level: "private", linkRole: "view", pinnedVersion: null })).toBe("restricted");
    expect(accessOf({ level: "invited", linkRole: "view", pinnedVersion: null })).toBe("restricted");
    expect(accessOf({ level: "public", linkRole: "view", pinnedVersion: null })).toBe("public");
  });
  it("turns restricted into invited only when someone is invited", () => {
    expect(levelFor("restricted", 0)).toBe("private");
    expect(levelFor("restricted", 2)).toBe("invited");
    expect(levelFor("link", 0)).toBe("link");
  });
});

describe("the conflict diff", () => {
  it("keeps shared lines and marks what each side has alone", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([
      { kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "B" }, { kind: "same", text: "c" },
    ]);
  });
});

describe("formatting", () => {
  it("says how long ago in the short words the list uses", () => {
    const now = 1_000_000_000_000;
    expect(ago(now - 20_000, now)).toBe("just now");
    expect(ago(now - 3 * 60_000, now)).toBe("3m ago");
    expect(ago(now - 5 * 3600_000, now)).toBe("5h ago");
    expect(ago(now - 2 * 86_400_000, now)).toBe("2d ago");
  });
  it("makes initials from names and emails", () => {
    expect(initials("Maya Rossi")).toBe("MR");
    expect(initials("tom@example.test")).toBe("T");
    expect(initials("ana.lima@example.test")).toBe("AL");
  });
});
