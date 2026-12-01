import assert from "node:assert/strict";
import test from "node:test";

import {
  ARTIFACTS_PARTITION,
  ARTIFACTS_WEBRTC_POLICY,
  artifactsFrameNavigationAllowed,
  artifactsNavigationAllowed,
  artifactsOrigins,
  createArtifactsWindow,
} from "./artifacts-window.mjs";

const ORIGINS = { artifactsUrl: "https://artifacts.dusk.bot", usercontentOrigin: "https://usercontent.dusk.bot", accountUrl: "https://dusk.bot" };

function fakeElectron() {
  const made = { partitions: [], windows: [], opened: [] };
  const session = {
    request: null,
    check: null,
    setPermissionRequestHandler(handler) { this.request = handler; },
    setPermissionCheckHandler(handler) { this.check = handler; },
  };
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.loaded = [];
      this.handlers = {};
      this.webContents = {
        policy: null,
        openHandler: null,
        setWebRTCIPHandlingPolicy: (policy) => { this.webContents.policy = policy; },
        setWindowOpenHandler: (handler) => { this.webContents.openHandler = handler; },
        on: (name, handler) => { this.handlers[name] = handler; },
      };
      made.windows.push(this);
    }
    loadURL(url) { this.loaded.push(url); return Promise.resolve(); }
  }
  return {
    made,
    session,
    electron: {
      BrowserWindow,
      session: { fromPartition: (name) => { made.partitions.push(name); return session; } },
      shell: { openExternal: (url) => { made.opened.push(url); return Promise.resolve(); } },
    },
  };
}

const prevented = () => {
  const event = { stopped: false, preventDefault() { this.stopped = true; } };
  return event;
};

test("the window runs in its own persistent partition, with WebRTC kept off non-proxied UDP", () => {
  const { electron, made } = fakeElectron();
  const win = createArtifactsWindow({ electron, url: "https://artifacts.dusk.bot/a/a0123456789abcdefghijk", ...ORIGINS });
  assert.deepEqual(made.partitions, [ARTIFACTS_PARTITION]);
  assert.equal(ARTIFACTS_PARTITION, "persist:artifacts");
  assert.equal(win.webContents.policy, "disable_non_proxied_udp");
  assert.equal(ARTIFACTS_WEBRTC_POLICY, "disable_non_proxied_udp");
  const prefs = win.options.webPreferences;
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.nodeIntegrationInSubFrames, false);
  assert.equal(prefs.webviewTag, false);
  assert.equal(prefs.preload, undefined);
  assert.deepEqual(win.loaded, ["https://artifacts.dusk.bot/a/a0123456789abcdefghijk"]);
});

test("only fullscreen and sanitized clipboard writes are granted", () => {
  const { electron, session } = fakeElectron();
  createArtifactsWindow({ electron, url: "https://artifacts.dusk.bot/", ...ORIGINS });
  for (const permission of ["media", "geolocation", "notifications", "midi", "pointerLock", "openExternal", "clipboard-read", "hid", "serial", "usb"]) {
    let granted = null;
    session.request(null, permission, (answer) => { granted = answer; });
    assert.equal(granted, false, permission);
    assert.equal(session.check(null, permission), false, permission);
  }
  for (const permission of ["fullscreen", "clipboard-sanitized-write"]) {
    let granted = null;
    session.request(null, permission, (answer) => { granted = answer; });
    assert.equal(granted, true, permission);
  }
});

test("the window navigates only to the artifacts app and the account sign-in", () => {
  const { electron } = fakeElectron();
  const win = createArtifactsWindow({ electron, url: "https://artifacts.dusk.bot/", ...ORIGINS });
  for (const [url, allowed] of [
    ["https://artifacts.dusk.bot/a/x", true],
    ["https://dusk.bot/v1/artifacts/handoff?state=s", true],
    ["https://usercontent.dusk.bot/shim/v1", false],
    ["https://evil.example/", false],
    ["http://artifacts.dusk.bot/", false],
    ["javascript:alert(1)", false],
    ["file:///etc/passwd", false],
  ]) {
    const event = prevented();
    win.handlers["will-navigate"](event, url);
    assert.equal(!event.stopped, allowed, url);
  }
  const redirect = prevented();
  win.handlers["will-redirect"](redirect, "https://evil.example/", false, true);
  assert.equal(redirect.stopped, true);
});

test("frames load the shim from the user-content origin and artifacts only their own document", () => {
  const origins = artifactsOrigins(ORIGINS);
  const shim = (url) => ({ isMainFrame: false, url, frame: { origin: "https://artifacts.dusk.bot" } });
  const artifact = (url) => ({ isMainFrame: false, url, frame: { origin: "null" } });
  assert.equal(artifactsFrameNavigationAllowed(shim("https://usercontent.dusk.bot/shim/v1?parent=x#n=y"), origins), true);
  assert.equal(artifactsFrameNavigationAllowed(shim("https://evil.example/"), origins), false);
  assert.equal(artifactsFrameNavigationAllowed(shim("https://dusk.bot/dashboard"), origins), false);
  assert.equal(artifactsFrameNavigationAllowed(artifact("about:srcdoc"), origins), true);
  assert.equal(artifactsFrameNavigationAllowed(artifact("https://usercontent.dusk.bot/shim/v1"), origins), false);
  assert.equal(artifactsFrameNavigationAllowed(artifact("https://evil.example/"), origins), false);
  const { electron } = fakeElectron();
  const win = createArtifactsWindow({ electron, url: "https://artifacts.dusk.bot/", ...ORIGINS });
  const details = { ...artifact("https://evil.example/"), stopped: false, preventDefault() { this.stopped = true; } };
  win.handlers["will-frame-navigate"](details);
  assert.equal(details.stopped, true);
  const webview = prevented();
  win.handlers["will-attach-webview"](webview);
  assert.equal(webview.stopped, true);
});

test("new windows are refused; an https link goes to the browser", async () => {
  const { electron, made } = fakeElectron();
  const win = createArtifactsWindow({ electron, url: "https://artifacts.dusk.bot/", ...ORIGINS });
  assert.deepEqual(win.webContents.openHandler({ url: "https://example.com/x" }), { action: "deny" });
  assert.deepEqual(win.webContents.openHandler({ url: "http://example.com/x" }), { action: "deny" });
  assert.deepEqual(win.webContents.openHandler({ url: "file:///etc/passwd" }), { action: "deny" });
  await Promise.resolve();
  assert.deepEqual(made.opened, ["https://example.com/x"]);
});

test("refuses an address off the artifacts host and origins that are the same", () => {
  const { electron } = fakeElectron();
  assert.throws(() => createArtifactsWindow({ electron, url: "https://evil.example/", ...ORIGINS }));
  assert.throws(() => artifactsOrigins({ artifactsUrl: "https://artifacts.dusk.bot", usercontentOrigin: "https://artifacts.dusk.bot" }));
  assert.equal(artifactsNavigationAllowed("https://dusk.bot/x", artifactsOrigins({ artifactsUrl: "https://artifacts.dusk.bot", usercontentOrigin: "https://usercontent.dusk.bot" })), false);
});
