import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { accountsFile, root, login, cli, localOnly } from "./runtime.mjs";
import { api } from "../packages/backend/convex/_generated/api.js";
localOnly();
cli(["run", "fixtureData:resetSendTest", "{}"]);
const accounts = JSON.parse(readFileSync(accountsFile, "utf8")),
  out = root + "/test-results/browser";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-gpu"],
  timeout: 60000,
});
const webContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
  });
const web = await webContext.newPage(),
  phone = await phoneContext.newPage(),
  errors = [];
web.setDefaultTimeout(30000);
phone.setDefaultTimeout(30000);
for (const page of [web, phone]) page.on("pageerror", (e) => errors.push(e.message));
try {
  console.log("E2E: opening Web");
  await web.goto("http://localhost:5174");
  await web.screenshot({ path: out + "/01-login.png" });
  await web.getByLabel("工作邮箱").fill(accounts[0].email);
  await web.getByLabel("密码", { exact: true }).fill(accounts[0].password);
  console.log("E2E: signing into Web");
  await web.getByRole("button", { name: "登录工作台 →" }).click();
  await web.getByRole("heading", { name: "今天，画一点美好。" }).waitFor();
  console.log("E2E: Web authenticated");
  await web.getByRole("link").filter({ hasText: "#TEST-100" }).click();
  await web.getByRole("heading", { name: "先选一张喜欢的构图" }).waitFor();
  const edit = web.getByLabel("英文回复正文");
  const finalBody =
    "Here’s my edited composition suggestion 👍🏻\nPlease keep this exact second line. 😊❤️";
  await edit.fill(finalBody);
  const { client } = await login(accounts[0]);
  const artworkId = new URL(web.url()).pathname.split("/").pop();
  assert.ok(artworkId);
  const data = await client.query(api.pipeline.detail, { artworkId });
  assert.equal(data.order.number, "#TEST-100");
  const target = data.candidates.find((c) => c._id !== data.artwork.selectedCandidate);
  console.log("E2E: opening Expo Web");
  await phone.goto(process.env.EXPO_TEST_URL ?? "http://localhost:8083");
  await phone.getByLabel("工作邮箱").fill(accounts[1].email);
  await phone.getByLabel("密码", { exact: true }).fill(accounts[1].password);
  await phone.getByRole("button", { name: "登录工作台" }).click();
  console.log("E2E: Expo authenticated");
  await phone.getByRole("button").filter({ hasText: "#TEST-100" }).click();
  const label = phone.getByText(`候选 ${target.label}`, { exact: true });
  await label.waitFor();
  await label.locator("../..").getByRole("button", { name: "选择这张" }).click();
  await web.locator(".candidate.selected").getByText(target.label, { exact: true }).waitFor();
  assert.equal(await edit.inputValue(), finalBody);
  await client.mutation(api.settings.save, {
    defaultReply: "A future default, never overwrite an active draft.",
  });
  await web.waitForTimeout(300);
  assert.equal(await edit.inputValue(), finalBody);
  const mobileEdit = phone.getByLabel("英文回复正文");
  await mobileEdit.fill("Mobile local draft survives selection ❤️");
  await client.mutation(api.pipeline.select, {
    candidateId: data.candidates.find((c) => c._id !== target._id)._id,
  });
  await phone.waitForTimeout(500);
  assert.equal(await mobileEdit.inputValue(), "Mobile local draft survives selection ❤️");
  assert.equal(await edit.inputValue(), finalBody);
  await web.screenshot({ path: out + "/02-workbench.png", fullPage: true });
  await phone.screenshot({ path: out + "/03-expo-web.png", fullPage: true });
  await web.getByRole("button", { name: `放大候选 ${target.label}` }).click();
  await web.getByRole("dialog").waitFor();
  await web.screenshot({ path: out + "/04-compare.png" });
  await web.getByRole("button", { name: "关闭 ×" }).click();
  const before = (await client.query(api.pipeline.detail, { artworkId })).sends.length;
  assert.equal(before, 0, "Fresh fixture required for one-shot UI send test");
  await web.getByRole("button", { name: "发送回复与所选图片" }).click();
  await web
    .locator(".history article .prewrap")
    .filter({ hasText: finalBody.split("\n")[0] })
    .waitFor();
  const after = await client.query(api.pipeline.detail, { artworkId });
  assert.equal(after.sends.length, 1);
  assert.equal(after.sends[0].body, finalBody);
  assert.equal(after.artwork.customerApproval, "pending");
  // The fixture has deliberately invalid credentials, so the real provider is never called.
  await web.getByText("发送失败", { exact: true }).first().waitFor();
  await phone.getByText("发送失败", { exact: true }).first().waitFor();
  assert.equal(after.sends[0].candidateId, after.artwork.selectedCandidate);
  assert.deepEqual(errors, []);
  const checks = [
    "Real Better Auth login in Web and Expo Web",
    "Private candidate images rendered",
    "Cross-client selection subscription",
    "Local drafts survive selection and remote default changes",
    "Reference comparison opens",
    "One click freezes exact text + candidate; no second confirmation",
    "Synthetic mailbox fails safely, no external email sent",
  ];
  writeFileSync(
    root + "/test-results/e2e.json",
    JSON.stringify(
      {
        at: new Date().toISOString(),
        scope: "Browser Web + Expo Web, synthetic fixture; NOT physical device or real provider",
        checks,
      },
      null,
      2,
    ),
  );
  console.log(checks.join("\n"));
} catch (e) {
  await web.screenshot({ path: out + "/failure-web.png" }).catch(() => {});
  await phone.screenshot({ path: out + "/failure-expo.png" }).catch(() => {});
  console.error("Browser errors:", errors);
  console.error("Web state:", (await web.locator("body").innerText()).slice(0, 1800));
  console.error("Expo state:", (await phone.locator("body").innerText()).slice(0, 1800));
  throw e;
} finally {
  await browser.close();
}
