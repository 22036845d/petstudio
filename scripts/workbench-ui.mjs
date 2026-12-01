import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { api } from "../packages/backend/convex/_generated/api.js";
import { accountsFile, cli, localOnly, login, origin } from "./runtime.mjs";

localOnly();
cli(["run", "fixtureData:resetSendTest", "{}"]);
const account = JSON.parse(readFileSync(accountsFile, "utf8"))[0];
const { client } = await login(account);
const rows = await client.query(api.pipeline.list, { includeCovers: true });
const fixture = rows.find(
  ({ order }) => order.workspace === "fixture-studio" && order.number === "#TEST-100",
);
assert.ok(fixture?.artworks[0]?.coverCandidateId);
const artworkId = fixture.artworks[0]._id;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-gpu"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(60000);
  await page.goto(origin);
  await page.getByLabel("工作邮箱").fill(account.email);
  await page.getByLabel("密码", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "登录工作台 →" }).click();
  const row = page.locator(".order-row").filter({ hasText: "#TEST-100" });
  await row.locator(".order-cover img").waitFor();
  assert.equal(await row.locator(".order-cover img").evaluate((img) => img.naturalWidth), 160);
  await row.click();
  const cards = page.locator(".candidate"),
    editor = page.getByLabel("英文回复正文");
  await cards.nth(2).locator("img").waitFor();
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1152, 640],
    [1024, 600],
  ]) {
    await page.setViewportSize({ width, height });
    const extent = await page.locator(".work-surface").evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      last: el.querySelector(".reply-actions .primary").getBoundingClientRect().bottom,
      first: el.querySelector(".order-navigation").getBoundingClientRect().top,
      cardHeight: el.querySelector(".candidate-image img").getBoundingClientRect().height,
      scroll: window.scrollY,
      overflow: document.documentElement.scrollWidth > innerWidth,
    }));
    assert.ok(
      !extent.overflow &&
        extent.scroll === 0 &&
        extent.first >= 0 &&
        extent.last <= height &&
        extent.cardHeight >= 100,
      JSON.stringify({ width, height, ...extent }),
    );
  }
  const body = "Here’s the composition I recommend 👍🏻\nMy final line ❤️";
  await editor.fill(body);
  await cards.nth(0).getByRole("button", { name: "选择", exact: true }).click();
  const selected = await client.query(api.pipeline.detail, { artworkId });
  assert.equal(selected.sends.length, 0);
  await cards.nth(1).getByRole("button", { name: "选择并发送", exact: true }).dblclick();
  await page.locator(".history article .prewrap").filter({ hasText: "My final line" }).waitFor();
  const result = await client.query(api.pipeline.detail, { artworkId }),
    source = await client.query(api.mail.target, { artworkId });
  const b = result.candidates.find(
    (c) => c.label === "B" && c.batchId === result.artwork.latestBatch,
  );
  assert.ok(b && source);
  assert.equal(result.sends.length, 1);
  assert.equal(result.artwork.selectedCandidate, b._id);
  assert.equal(result.sends[0].candidateId, b._id);
  assert.equal(result.sends[0].imageHash, b.delivery?.hash ?? b.contentHash);
  assert.equal(result.sends[0].sourceMessageId, source.sourceMessageId);
  assert.equal(result.sends[0].body, body);
  assert.equal(result.artwork.customerApproval, "pending");
  console.log(
    "Verified four desktop viewports, 160px private order cover, selection alone, double-click quick send, frozen text, attachment and original thread in the local synthetic mailbox.",
  );
} finally {
  await browser.close();
}
