import path from "node:path";

/**
 * What differs per operating system when a cloud bot uses this computer (mac-control-tools.mjs):
 * the login shell, the program that opens a file, link or app, the log folder and the screenshot programs to try.
 * Only a platform listed here serves cloud jobs.
 */
const PROFILES = {
  darwin: {
    shell: "/bin/zsh",
    zipFolder: "ditto -c -k --keepParent",
    opener: { file: "/usr/bin/open", opensApps: true },
    logDir: (home) => path.join(home, "Library", "Logs", "Dusk Bot"),
    screenshots: [
      { file: "/usr/sbin/screencapture", args: (out) => ["-x", "-t", "jpg", out], shrink: { file: "/usr/bin/sips", args: (out) => ["-Z", "1600", out] } },
    ],
    screenshotDenied: "macOS did not allow a screenshot: allow Dusk Bot under System Settings > Privacy & Security > Screen Recording",
  },
  linux: {
    shell: "/bin/bash",
    zipFolder: "zip -r",
    opener: { file: "xdg-open", opensApps: false },
    logDir: (home, env) => path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), "dusk-bot"),
    // Wayland first (grim), then X11; each is tried in order and the first one installed wins
    screenshots: [
      { file: "grim", args: (out) => ["-t", "jpeg", out] },
      { file: "gnome-screenshot", args: (out) => ["-f", out] },
      { file: "scrot", args: (out) => ["-o", out] },
      { file: "import", args: (out) => ["-window", "root", out] },
    ],
    screenshotDenied: "no screenshot program worked: install grim (Wayland) or scrot (X11)",
  },
};

export const computerProfile = (platform = process.platform) => PROFILES[platform] ?? null;

/** What the person calls this machine in dialogs and in what a bot is told. */
export const deviceName = (platform = process.platform) => (platform === "darwin" ? "Mac" : "computer");

export const servesComputerJobs =(platform = process.platform) => platform in PROFILES;
