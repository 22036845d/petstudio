import { networkInterfaces } from "node:os";
import { writeFileSync } from "node:fs";
import { localOnly, url, site, root, cli } from "./runtime.mjs";
localOnly();
const interfaces = networkInterfaces();
const addresses = [...(interfaces.en0 ?? []), ...Object.values(interfaces).flat().filter(Boolean)];
const address = addresses.find(
  (a) =>
    a.family === "IPv4" &&
    !a.internal &&
    /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
);
if (!address)
  throw Error("No private LAN IPv4 address found. Use the Convex Cloud endpoints instead.");
const clientUrl = new URL(url),
  authUrl = new URL(site);
clientUrl.hostname = address.address;
authUrl.hostname = address.address;
for (const endpoint of [new URL("/version", clientUrl), new URL("/api/auth/ok", authUrl)]) {
  const r = await fetch(endpoint, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error("The local Convex endpoint is not reachable through the LAN address.");
}
const origin = `exp://${address.address}:8084`;
let previous = "";
try {
  previous = cli(["env", "get", "ADDITIONAL_TRUSTED_ORIGINS"]);
} catch {}
const origins = [
  ...new Set([
    ...previous
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    "http://localhost:8083",
    origin,
  ]),
];
cli(["env", "set", "ADDITIONAL_TRUSTED_ORIGINS"], origins.join(",") + "\n");
writeFileSync(
  root + "/apps/mobile/.env.local",
  `EXPO_PUBLIC_CONVEX_URL=${clientUrl.origin}\nEXPO_PUBLIC_CONVEX_SITE_URL=${authUrl.origin}\n`,
  { mode: 0o600 },
);
console.log("Both local Convex endpoints are reachable through the LAN. Expo environment updated.");
console.log("Run pnpm dev:mobile, then scan its QR code from the same trusted Wi-Fi.");
console.log("Physical device execution has not been verified by this script.");
