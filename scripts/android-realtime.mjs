import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { accountsFile, localOnly, login, origin, site, url } from "./runtime.mjs";
import { api } from "../packages/backend/convex/_generated/api.js";

let stage = "opening the isolated fixture";
process.on("uncaughtException", (error) => {
  const reason = error.message.split("\n")[0].replace(/%/g, "%25").slice(0, 220);
  console.error("::error title=Native verification::" + stage + " — " + reason);
  process.exit(1);
});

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
stage = "installing Expo Go";
adb("install", "-r", "-g", path.join(process.env.RUNNER_TEMP, "expo-go.apk"));
adb("shell", "input", "keyevent", "KEYCODE_WAKEUP");
adb("shell", "wm", "dismiss-keyguard");
adb(
  "shell",
  "am",
  "start",
  "-a",
  "android.intent.action.VIEW",
  "-d",
  "'exp://127.0.0.1:8084?__expo_disable_fab=1&__expo_disable_auto_launch=1&__expo_disable_onboarding=1'",
  "host.exp.exponent",
);
stage = "starting Chrome";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  stage = "signing in to the web workbench";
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
  stage = "signing in on Android and selecting A";
  device("select");
  stage = "receiving Android selection in Chrome";
  await cards.nth(0).getByRole("button", { name: "已选", exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  await cards.nth(1).getByRole("button", { name: "选择", exact: true }).click();
  stage = "receiving the web selection on Android";
  device("observe");
  const end = await detail();
  assert.equal(end.candidates.find((c) => c._id === end.artwork.selectedCandidate)?.label, "B");
  assert.equal(end.sends.length, initial.sends.length);
  stage = "freezing an explicitly sent Android reply in the isolated mailbox";
  device("send-fixture");
  const finalText = "My Android composition reply.";
  await page.locator(".history article .prewrap").filter({ hasText: finalText }).first().waitFor();
  const sent = await detail();
  const target = await client.query(api.mail.target, { artworkId });
  const choice = sent.candidates.find((c) => c._id === sent.artwork.selectedCandidate);
  assert.equal(sent.sends.length, initial.sends.length + 1);
  const attempt = sent.sends[0];
  assert.equal(choice.label, "B");
  assert.equal(attempt.candidateId, choice._id);
  assert.equal(attempt.imageHash, choice.delivery?.hash ?? choice.contentHash);
  assert.equal(attempt.sourceMessageId, target.sourceMessageId);
  assert.equal(attempt.body, finalText);
  assert.equal(sent.artwork.customerApproval, "pending");
  assert.equal(await editor.inputValue(), draft);
  console.log(
    "Two Better Auth accounts, native Android and Chrome, three candidates, two-way live selection, unchanged multiline draft and one explicitly submitted synthetic Android reply verified.",
  );
} finally {
  await browser.close();
}
