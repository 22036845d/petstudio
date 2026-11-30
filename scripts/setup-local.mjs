import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { localOnly, cli, site, origin, accountsFile } from "./runtime.mjs";
localOnly();
cli(["env", "set", "ENABLE_TEST_FIXTURES"], "true\n");
const accounts = existsSync(accountsFile)
  ? JSON.parse(readFileSync(accountsFile, "utf8"))
  : ["Web", "Mobile"].map((name) => ({
      name: `PetStudio ${name}`,
      email: `test-${randomUUID()}@petstudio.example`,
      password: randomBytes(24).toString("base64url"),
    }));
writeFileSync(accountsFile, JSON.stringify(accounts, null, 2) + "\n", { mode: 0o600 });
for (const account of accounts) {
  const send = async (route) =>
    fetch(site + "/api/auth/" + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(account),
    });
  let res = await send("sign-in/email");
  if (!res.ok) res = await send("sign-up/email");
  if (!res.ok) throw Error(`Account provisioning failed (${res.status})`);
  const data = await res.json();
  cli([
    "run",
    "members:grant",
    JSON.stringify({ subject: data.user.id, name: account.name, workspace: "fixture-studio" }),
  ]);
}
const art = cli(["run", "fixtures:seed", "{}"]);
console.log("Local Better Auth accounts verified; synthetic test workspace seeded.");
console.log("Private credentials:", accountsFile);
console.log("Artwork:", art);
