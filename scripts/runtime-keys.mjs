import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

const dir = join(homedir(), ".config", "petstudio");
const backend = fileURLToPath(new URL("../packages/backend/", import.meta.url));
const deployment = parseEnv(readFileSync(join(backend, ".env.local"), "utf8"));
const url = deployment.CONVEX_URL ?? deployment.VITE_CONVEX_URL;
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
  throw Error("This command configures the local Convex backend only.");
mkdirSync(dir, { recursive: true, mode: 0o700 });
function invoke(args, input) {
  const r = spawnSync(process.execPath, ["node_modules/convex/bin/main.js", ...args], {
    cwd: backend,
    input,
    encoding: "utf8",
    timeout: 120000,
  });
  if (r.status !== 0)
    throw Error(
      "Convex " +
        args.slice(0, 2).join(" ") +
        " failed. Provider output suppressed to protect credentials.",
    );
  return r.stdout.trim();
}
function readPrivate(file) {
  const st = lstatSync(file);
  if (!st.isFile() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid?.())
    throw Error("Expected a private file owned by this operator (chmod 600).");
  return readFileSync(file, "utf8");
}
for (const [file, key] of [
  ["runtime.env", "OPENAI_API_KEY"],
  ["gmail.env", "GMAIL_APP_PASSWORD"],
]) {
  const dest = join(dir, file);
  if (!existsSync(dest)) writeFileSync(dest, key + "=\n", { flag: "wx", mode: 0o600 });
  const val = parseEnv(readPrivate(dest))[key]?.trim();
  if (!val) {
    console.log("Awaiting", key, "in", dest);
    continue;
  }
  const value = key === "GMAIL_APP_PASSWORD" ? val.replace(/\s/g, "") : val;
  if (key === "GMAIL_APP_PASSWORD" ? !/^[A-Za-z0-9]{16}$/.test(value) : !/^[^\s]{20,}$/.test(value))
    throw Error("Incomplete " + key);
  invoke(["env", "set", key], value + "\n");
  console.log("Configured server-only", key);
}
const bindingPath = join(dir, "staging", "binding.json");
if (existsSync(bindingPath)) {
  const binding = JSON.parse(readPrivate(bindingPath));
  if (binding.workspace !== "gmail-test") throw Error("Expected the isolated gmail-test workspace");
  invoke(["env", "set", "GMAIL_TEST_BINDING"], JSON.stringify(binding) + "\n");
  console.log("Configured private test source");
}
