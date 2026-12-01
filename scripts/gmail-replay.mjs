import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { localOnly, backend } from "./runtime.mjs";
localOnly();
const workspace = "gmail-test";
function call(name, args) {
  const r = spawnSync(
    process.execPath,
    ["node_modules/convex/bin/main.js", "run", name, JSON.stringify(args)],
    { cwd: backend, encoding: "utf8", timeout: 120000 },
  );
  if (r.status !== 0)
    throw Error(
      "Convex " +
        name +
        " failed. " +
        r.stderr.replace(/https?:\/\/[^\s]+/g, "[endpoint]").slice(0, 500),
    );
  return JSON.parse(r.stdout);
}
const path = process.argv[2] || join(homedir(), ".config", "petstudio", "staging", "incoming.eml");
if (statSync(path).size > 25 * 1024 * 1024) throw Error("Sample MIME exceeds 25 MiB");
const dest = call("gmailTest:uploadUrl", { workspace });
const response = await fetch(dest, {
  method: "POST",
  headers: { "Content-Type": "message/rfc822" },
  body: readFileSync(path),
});
if (!response.ok) throw Error("Private source upload failed");
const { storageId } = await response.json();
const ids = call("gmailTest:importEml", { workspace, storageId });
console.log("Automatic batches:", JSON.stringify(ids));
