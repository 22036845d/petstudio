import { readFileSync, mkdirSync } from "node:fs";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
export const root = fileURLToPath(new URL("../", import.meta.url)),
  backend = path.join(root, "packages/backend");
const require = createRequire(path.join(backend, "package.json"));
export const { ConvexHttpClient, ConvexClient } = require("convex/browser");
const env = parseEnv(readFileSync(path.join(backend, ".env.local"), "utf8"));
export const url = env.CONVEX_URL ?? env.VITE_CONVEX_URL,
  site = env.CONVEX_SITE_URL ?? env.VITE_CONVEX_SITE_URL,
  origin = "http://localhost:5174";
export const privateDir = path.join(root, ".demo"),
  accountsFile = path.join(privateDir, "accounts.json");
mkdirSync(privateDir, { recursive: true, mode: 0o700 });
export function localOnly() {
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw Error("This script only operates on the local test deployment.");
}
export function cli(args, input) {
  const r = spawnSync(process.execPath, ["node_modules/convex/bin/main.js", ...args], {
    cwd: backend,
    input,
    encoding: "utf8",
  });
  if (r.status !== 0) throw Error(`Convex ${args[0]} failed: ${r.stderr}`);
  return r.stdout.trim();
}
export async function login(account) {
  const response = await fetch(site + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  if (!response.ok) throw Error(`Sign-in failed (${response.status})`);
  const cookie = response.headers
    .getSetCookie()
    .map((s) => s.split(";")[0])
    .join("; ");
  const tokenResponse = await fetch(site + "/api/auth/convex/token", {
    headers: { Cookie: cookie, Origin: origin },
  });
  if (!tokenResponse.ok) throw Error("JWT exchange failed");
  const { token } = await tokenResponse.json();
  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  return { client, token };
}
