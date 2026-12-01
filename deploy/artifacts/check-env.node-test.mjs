import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseEnv, problems } from "./check-env.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ART = "dusk-artifacts-preview.apps.siddz.com";
const UC = "dusk-usercontent-preview.apps.siddz.com";
const good = {
  DUSK_ARTIFACTS_PUBLIC_URL: `https://${ART}`,
  DUSK_ARTIFACTS_USERCONTENT_ORIGIN: `https://${UC}`,
  DUSK_ARTIFACTS_USERCONTENT_MODE: "opaque",
  MONGODB_URI: "mongodb://u:p@127.0.0.1:29018/dusk_artifacts_preview",
  MONGODB_DB: "dusk_artifacts_preview",
  DUSK_ARTIFACTS_DATA: "/var/lib/dusk-artifacts-preview",
};

test("a matching preview env passes", () => {
  assert.deepEqual(problems("artifacts", "preview", good, ART, UC), []);
});

test("an account database is refused", () => {
  for (const db of ["dusk", "dusk_prod"]) assert.match(problems("artifacts", "preview", { ...good, MONGODB_DB: db }, ART, UC).join(), /account database/);
  assert.match(problems("artifacts", "production", good, "artifacts.dusk.bot", "usercontent.dusk.bot").join(), /MONGODB_DB is not dusk_artifacts/);
});

test("origins must be the hosts being deployed", () => {
  const bad = problems("artifacts", "preview", good, "x.apps.siddz.com", "y.apps.siddz.com");
  assert.equal(bad.length, 2);
  assert.match(problems("artifacts", "preview", { ...good, DUSK_ARTIFACTS_PARENT_ORIGINS: "https://other" }, ART, UC).join(), /PARENT_ORIGINS/);
  assert.match(problems("artifacts", "preview", { ...good, DUSK_ARTIFACTS_USERCONTENT_MODE: "site" }, ART, UC).join(), /registrable domain/);
});

test("the usercontent host gets no secrets", () => {
  const uc = { DUSK_ARTIFACTS_PUBLIC_URL: good.DUSK_ARTIFACTS_PUBLIC_URL, DUSK_ARTIFACTS_USERCONTENT_ORIGIN: good.DUSK_ARTIFACTS_USERCONTENT_ORIGIN, DUSK_ARTIFACTS_USERCONTENT_MODE: "opaque" };
  assert.deepEqual(problems("usercontent", "preview", uc, ART, UC), []);
  assert.match(problems("usercontent", "preview", { ...uc, MONGODB_URI: "x", DUSK_ARTIFACTS_SECRET: "y" }, ART, UC).join(), /MONGODB_URI.*DUSK_ARTIFACTS_SECRET/);
});

test("parseEnv matches the deploy CLI on quotes and comments", () => {
  assert.deepEqual(parseEnv('A="x\\ny"\nB=\'z\'\nC=v # note\n# D=1\n'), { A: "x\ny", B: "z", C: "v" });
});

test("env.mjs splits [artifacts] by stage and keeps secrets off usercontent", () => {
  const dir = mkdtempSync(join(tmpdir(), "dusk-art-env-"));
  try {
    const source = join(dir, "dusk.env");
    writeFileSync(source, [
      "# [account]", "MONGODB_URI=account", "DUSK_BREVO_API_KEY=brevo",
      "# [artifacts]", "DUSK_ARTIFACTS_PUBLIC_VIEWING=1", `DUSK_ARTIFACTS_PUBLIC_URL_PREVIEW=https://${ART}`,
      "DUSK_ARTIFACTS_PUBLIC_URL_PRODUCTION=https://artifacts.dusk.bot", "ARTIFACTS_MONGODB_URI_PREVIEW=artp",
      "ARTIFACTS_MONGODB_URI_PRODUCTION=arta", "ARTIFACTS_DUSK_BREVO_API_KEY_PRODUCTION=${DUSK_BREVO_API_KEY}", "",
    ].join("\n"));
    chmodSync(source, 0o600);
    const build = (target) => {
      const out = join(dir, `${target}.env`);
      execFileSync("node", [join(ROOT, "deploy/env.mjs"), target, out], { env: { ...process.env, DUSK_ENV: source } });
      return parseEnv(readFileSync(out, "utf8"));
    };
    assert.deepEqual(build("artifacts-preview"), { DUSK_ARTIFACTS_PUBLIC_VIEWING: "1", DUSK_ARTIFACTS_PUBLIC_URL: `https://${ART}`, MONGODB_URI: "artp" });
    assert.deepEqual(build("artifacts-production"), { DUSK_ARTIFACTS_PUBLIC_VIEWING: "1", DUSK_ARTIFACTS_PUBLIC_URL: "https://artifacts.dusk.bot", MONGODB_URI: "arta", DUSK_BREVO_API_KEY: "brevo" });
    assert.deepEqual(build("usercontent-production"), { DUSK_ARTIFACTS_PUBLIC_URL: "https://artifacts.dusk.bot" });
    assert.equal(build("production").MONGODB_URI, "account");
    writeFileSync(source, "# [artifacts]\nDUSK_ARTIFACTS_A=1\nARTIFACTS_DUSK_ARTIFACTS_A=2\n");
    const twice = spawnSync("node", [join(ROOT, "deploy/env.mjs"), "artifacts-preview", join(dir, "x")], { env: { ...process.env, DUSK_ENV: source }, encoding: "utf8" });
    assert.equal(twice.status, 1);
    assert.match(twice.stderr, /set twice/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
