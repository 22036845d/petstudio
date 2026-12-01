import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { accountsFile, localOnly, login, origin, site, url } from "./runtime.mjs";
import { api } from "../packages/backend/convex/_generated/api.js";

localOnly();
const accounts = JSON.parse(readFileSync(accountsFile, "utf8"));
const { client } = await login(accounts[0]);
const rows = await client.query(api.pipeline.list, {});
const fixture = rows.find(
  ({ order }) => order.workspace === "fixture-studio" && order.number === "#TEST-100",
);
assert.ok(fixture && process.env.RUNNER_TEMP);
const artworkId = fixture.artworks[0]._id;
const detail = () => client.query(api.pipeline.detail, { artworkId });
const initial = await detail();
assert.equal(initial.snapshot.model, "SYNTHETIC_TEST_FIXTURE");
const adb = (...args) => execFileSync("adb", args, { stdio: "inherit", timeout: 180000 });
for (const port of new Set(["8084", new URL(url).port, new URL(site).port])) {
  adb("reverse", "tcp:" + port, "tcp:" + port);
}
adb("install", "-r", "-g", path.join(process.env.RUNNER_TEMP, "expo-go.apk"));
adb(
  "shell",
  "am",
  "start",
  "-a",
  "android.intent.action.VIEW",
  "-d",
  "exp://127.0.0.1:8084",
  "host.exp.exponent",
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(origin);
  await page.getByLabel("工作邮箱").fill(accounts[0].email);
  await page.getByLabel("密码", { exact: true }).fill(accounts[0].password);
  await page.getByRole("button", { name: "登录工作台 →" }).click();
  await page.locator(".order-row").filter({ hasText: "#TEST-100" }).click();
  const cards = page.locator(".candidate");
  await cards.nth(2).locator("img").waitFor();
  assert.equal(await cards.count(), 3);
  const editor = page.getByLabel("英文回复正文");
  const draft = "My composition suggestion 👍🏻\nPlease keep this line.";
  await editor.fill(draft);
  const device = (step) =>
    execFileSync("python3", ["scripts/android-screen.py", step], {
      stdio: "inherit",
      timeout: 300000,
    });
  device("select");
  await cards.nth(0).getByRole("button", { name: "已选", exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  await cards.nth(1).getByRole("button", { name: "选择", exact: true }).click();
  device("observe");
  const end = await detail();
  assert.equal(end.candidates.find((c) => c._id === end.artwork.selectedCandidate)?.label, "B");
  assert.equal(end.sends.length, initial.sends.length);
  console.log(
    "Two Better Auth accounts, native Android and Chrome, three candidates, two-way live selection, unchanged multiline draft and no email submission verified.",
  );
} finally {
  await browser.close();
}
