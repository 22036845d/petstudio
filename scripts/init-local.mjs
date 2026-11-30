import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
const root = fileURLToPath(new URL("../", import.meta.url)),
  backend = root + "packages/backend";
function run(args, input) {
  const r = spawnSync(process.execPath, ["node_modules/convex/bin/main.js", ...args], {
    cwd: backend,
    input,
    encoding: "utf8",
    env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" },
  });
  if (r.status !== 0) throw Error(r.stderr);
  return r.stdout;
}
run(["init"]);
const env = parseEnv(readFileSync(backend + "/.env.local", "utf8")),
  url = env.CONVEX_URL ?? env.VITE_CONVEX_URL,
  site = env.CONVEX_SITE_URL ?? env.VITE_CONVEX_SITE_URL;
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
  throw Error("Refusing to change a cloud deployment with local setup.");
const configured = run(["env", "list"]);
for (const [name, value] of [
  ["BETTER_AUTH_SECRET", randomBytes(48).toString("hex")],
  ["CONNECTION_SEAL_KEY", randomBytes(32).toString("base64")],
])
  if (!configured.includes(name + "=")) run(["env", "set", name], value + "\n");
run(["env", "set", "SITE_URL"], "http://localhost:5174\n");
run(["env", "set", "ADDITIONAL_TRUSTED_ORIGINS"], "http://localhost:8083\n");
for (const [app, prefix] of [
  ["web", "VITE"],
  ["mobile", "EXPO_PUBLIC"],
])
  writeFileSync(
    root + `apps/${app}/.env.local`,
    `${prefix}_CONVEX_URL=${url}\n${prefix}_CONVEX_SITE_URL=${site}\n`,
    { mode: 0o600 },
  );
run(["dev", "--once", "--typecheck", "disable"]);
console.log(
  "Local backend configured. Keep `pnpm dev:backend` running, then use `pnpm setup:local` to provision isolated test accounts.",
);
