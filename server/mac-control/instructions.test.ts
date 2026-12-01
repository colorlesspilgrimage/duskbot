import { describe, expect, it } from "vitest";

import { cloudMacInstructions, cloudMacPrompt, forPlatform } from "./instructions.ts";
import { CLOUD_MAC_TOOLS, toolsFor } from "./tools.ts";

const limits = { mode: "auto" as const, limited: true, folders: ["~/work"] };

describe("what a bot is told about the computer it is linked to", () => {
  it("keeps the Mac wording for a Mac", () => {
    expect(cloudMacInstructions({ ...limits, platform: "darwin" })).toContain("the person's own Mac");
    expect(cloudMacInstructions({ ...limits, platform: "darwin" })).toContain("(zsh)");
    expect(toolsFor("darwin", CLOUD_MAC_TOOLS)).toBe(CLOUD_MAC_TOOLS);
  });

  it("says computer, bash and no apps for Linux", () => {
    const text = cloudMacInstructions({ ...limits, platform: "linux" });
    expect(text).not.toMatch(/\bMac\b/);
    expect(text).toContain("(bash)");
    expect(text).toContain("mac_open opens a link or a file there");
    const prompt = cloudMacPrompt({ ...limits, platform: "linux" });
    expect(prompt).not.toMatch(/\bMac\b/);
    expect(prompt).toContain("You cannot see or use the computer's screen");
  });

  it("describes the Linux tools without a Mac, keeping names and schemas", () => {
    const linux = toolsFor("linux", CLOUD_MAC_TOOLS);
    expect(linux.map((tool) => tool.name)).toEqual(CLOUD_MAC_TOOLS.map((tool) => tool.name));
    expect(linux.every((tool) => !/\bMac\b/.test(tool.description))).toBe(true);
    expect(linux.find((tool) => tool.name === "mac_exec")?.description).toContain("bash");
    expect(linux.find((tool) => tool.name === "mac_open")?.description).toContain("does not start apps");
    expect(linux.map((tool) => tool.inputSchema)).toEqual(CLOUD_MAC_TOOLS.map((tool) => tool.inputSchema));
  });

  it("leaves other platforms' text alone", () => {
    expect(forPlatform("the Mac (zsh)", "win32")).toBe("the Mac (zsh)");
    expect(forPlatform("the Mac (zsh)", "linux")).toBe("the computer (bash)");
  });
});
