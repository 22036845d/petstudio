import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { localOnly, cli, site, origin } from "./runtime.mjs";

localOnly();
const file = join(homedir(), ".config", "petstudio", "gmail-operator.json");
const account = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : {
      name: "PetStudio 测试",
      email: `gmail-test-${randomUUID()}@petstudio.example`,
      password: randomBytes(24).toString("base64url"),
    };
const post = (route) =>
  fetch(site + "/api/auth/" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(account),
  });
let r = await post("sign-in/email");
if (!r.ok && !existsSync(file)) r = await post("sign-up/email");
if (!r.ok) throw Error("Local operator login failed (" + r.status + ")");
const data = await r.json();
if (!existsSync(file))
  writeFileSync(file, JSON.stringify(account, null, 2) + "\n", { mode: 0o600, flag: "wx" });
cli([
  "run",
  "members:grant",
  JSON.stringify({ subject: data.user.id, workspace: "gmail-test", name: account.name }),
]);
console.log("Verified the local Gmail test operator; login details:", file);
