import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const app = path.join(root, "apps/mobile");
const output = path.join(root, "apps/web/dist/mobile");
const production = process.env.VERCEL_ENV === "production";
const host = (production && process.env.VERCEL_PROJECT_PRODUCTION_URL) || process.env.VERCEL_URL;
const origin = new URL(process.env.PETSTUDIO_MOBILE_ORIGIN || (host && "https://" + host));
if (origin.protocol !== "https:") throw Error("The native preview needs a public HTTPS origin.");
const env = { ...process.env, CI: "1", EXPO_NO_DOTENV: "1" };
for (const key of ["CONVEX_URL", "CONVEX_SITE_URL"]) {
  const value = env["EXPO_PUBLIC_" + key] || env["VITE_" + key];
  if (!value || new URL(value).protocol !== "https:")
    throw Error("Missing public HTTPS endpoint for " + key);
  env["EXPO_PUBLIC_" + key] = value;
}
const config = JSON.parse(await readFile(path.join(app, "app.json"), "utf8")).expo;
const installed = JSON.parse(
  await readFile(path.join(app, "node_modules/expo/package.json"), "utf8"),
);
const sdkVersion = installed.version.split(".")[0] + ".0.0";
const exportDir = await mkdtemp(path.join(tmpdir(), "petstudio-native-"));
const digest = (bytes, encoding) => createHash("sha256").update(bytes).digest(encoding);
const mime = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  xml: "application/xml",
  ttf: "font/ttf",
  otf: "font/otf",
};
async function publish(relative, ext, bundle) {
  const bytes = await readFile(path.join(exportDir, relative));
  const hash = digest(bytes, "hex");
  const file = hash + "." + ext;
  const contentType = bundle ? "application/javascript" : mime[ext];
  if (!contentType) throw Error("Unsupported exported asset type " + ext);
  await writeFile(path.join(output, "assets", file), bytes);
  return {
    key: createHash("md5").update(bytes).digest("hex"),
    hash: digest(bytes, "base64url"),
    fileExtension: bundle ? ".bundle" : "." + ext,
    contentType,
    url: new URL("/mobile/assets/" + file, origin).href,
  };
}
try {
  const built = spawnSync(
    process.execPath,
    [
      "node_modules/expo/bin/cli",
      "export",
      "--platform",
      "ios",
      "--platform",
      "android",
      "--no-bytecode",
      "--max-workers",
      "2",
      "--output-dir",
      exportDir,
    ],
    { cwd: app, env, stdio: "inherit" },
  );
  if (built.status !== 0) throw Error("Native export failed");
  const metadata = JSON.parse(await readFile(path.join(exportDir, "metadata.json"), "utf8"));
  await mkdir(path.join(output, "assets"), { recursive: true });
  for (const platform of ["android", "ios"]) {
    const files = metadata.fileMetadata[platform];
    const launchAsset = await publish(files.bundle, "js", true);
    const assets = await Promise.all(files.assets.map((a) => publish(a.path, a.ext, false)));
    const hash = digest(
      JSON.stringify([platform, origin.origin, launchAsset.hash, assets, config]),
      "hex",
    );
    const id = [
      hash.slice(0, 8),
      hash.slice(8, 12),
      "4" + hash.slice(13, 16),
      "8" + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join("-");
    const manifest = {
      id,
      createdAt: new Date().toISOString(),
      runtimeVersion: "exposdk:" + sdkVersion,
      launchAsset,
      assets,
      metadata: {},
      extra: {
        expoClient: {
          ...config,
          sdkVersion,
          hostUri: origin.host,
          platforms: ["ios", "android"],
          extra: { router: {} },
        },
        expoGo: { packagerOpts: { dev: false }, mainModuleName: "expo-router/entry" },
        scopeKey: "@anonymous/petstudio-" + digest(origin.origin, "hex").slice(0, 32),
        eas: {},
      },
    };
    await writeFile(path.join(output, platform + ".json"), JSON.stringify(manifest));
  }
} finally {
  await rm(exportDir, { recursive: true, force: true });
}
