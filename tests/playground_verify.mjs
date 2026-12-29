#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const htmlPath = resolve(process.argv[2] || "playground/index.html");
const outDir = resolve(process.argv[3] || "build/screenshots");
mkdirSync(outDir, { recursive: true });
const fileUrl = pathToFileURL(htmlPath).href;

let checks = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(`VERIFY FAILED: ${msg}`);
  checks++;
}

const consoleErrors = [];
const pageErrors = [];
const externalRequests = [];

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  page.on("console", msg => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", err => pageErrors.push(String(err)));
  page.on("request", req => {
    const u = req.url();
    if (!u.startsWith("file://") && !u.startsWith("data:") && !u.startsWith("blob:")) {
      externalRequests.push(u);
    }
  });

  await page.goto(fileUrl, { waitUntil: "load" });
  await page.waitForSelector('[data-testid="catalog-list"] [data-wf-idx]');

  // 0. Strict offline CSP meta tag present
  const cspContent = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  assert(
    cspContent &&
      cspContent.includes("default-src 'none'") &&
      cspContent.includes("connect-src 'none'") &&
      cspContent.includes("'wasm-unsafe-eval'"),
    `expected strict offline CSP meta tag, got: ${cspContent}`
  );

  // 1. All 31 workflows listed
  const totalCount = await page.locator('[data-testid="catalog-list"] [data-wf-idx]').count();
  assert(totalCount === 31, `expected 31 workflows in catalog, got ${totalCount}`);

  // 2. Search works
  await page.fill('[data-testid="catalog-search"]', "refund");
  const filteredCount = await page.locator('[data-testid="catalog-list"] [data-wf-idx]').count();
  assert(filteredCount >= 1 && filteredCount < 10, `search "refund" filtered catalog (got ${filteredCount})`);
  await page.fill('[data-testid="catalog-search"]', "");
  assert(await page.locator('[data-testid="catalog-list"] [data-wf-idx]').count() === 31, "clearing search restores 31");

  // Helper to select workflow by id
  const selectWf = async id => {
    await page.locator(`[data-testid="catalog-list"] [data-wf-id="${id}"][data-wf-preset="0"]`).first().click();
    await page.waitForTimeout(50);
  };

  // 3. Quotation live stepping: send -> audit & visited highlighting -> fail-closed money gate -> switch actor + check money -> accept
  await selectWf("quotation");
  const csum0 = await page.locator('[data-testid="checksum-pill"]').textContent();
  await page.locator('[data-testid="transitions-box"] [data-action="send"]').click();
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "sent", "quotation moved to sent");
  const csum1 = await page.locator('[data-testid="checksum-pill"]').textContent();
  assert(csum0 !== csum1, `checksum updated after step (${csum0} -> ${csum1})`);

  // Regression P1-1: visited state highlighting & Audit tab state names (zero "undefined"/"NaN")
  const visitedStepCount = await page.locator(".step-node.visited").count();
  assert(visitedStepCount >= 1, `expected >= 1 .step-node.visited after stepping, got ${visitedStepCount}`);
  const visitedGraphCount = await page.locator(".g-node.visited").count();
  assert(visitedGraphCount >= 1, `expected >= 1 .g-node.visited after stepping, got ${visitedGraphCount}`);

  await page.locator('[data-testid="tab-audit"]').click();
  const auditTxt = await page.locator("#tab-body").textContent();
  assert(auditTxt.includes("draft") && auditTxt.includes("sent"), `Audit panel must show draft -> sent, got: ${auditTxt}`);
  assert(!auditTxt.includes("undefined"), `Audit panel must not contain "undefined", got: ${auditTxt}`);
  assert(!auditTxt.includes("NaN"), `Audit panel must not contain "NaN", got: ${auditTxt}`);
  assert(!/null\s*(?:→|->)/.test(auditTxt), `Audit panel must render __create__ from_state cleanly (not null), got: ${auditTxt}`);

  // Switch role to customer & actor to bob, leave money_approved UNCHECKED -> expect MoneyGateBlocked error banner
  await page.selectOption('[data-testid="role-select"]', { label: "customer" });
  await page.fill('[data-testid="actor-input"]', "bob");
  await page.locator('[data-testid="transitions-box"] [data-action="accept"]').click();
  await page.waitForSelector('[data-testid="err-banner"].show');
  const errTxt = await page.locator('[data-testid="err-banner"]').textContent();
  assert(errTxt.includes("MoneyGateBlocked") || errTxt.includes("403"), `expected MoneyGateBlocked error, got: ${errTxt}`);

  // Check money_approved -> accept succeeds
  await page.check('[data-testid="money-approved"]');
  await page.locator('[data-testid="transitions-box"] [data-action="accept"]').click();
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "accepted", "quotation accepted after money approval");

  // Outbox tab renders cleanly with zero "undefined"/"NaN"
  await page.locator('[data-testid="tab-outbox"]').click();
  const outboxTxt = await page.locator("#tab-body").textContent();
  assert(!outboxTxt.includes("undefined") && !outboxTxt.includes("NaN"), `Outbox panel must not contain undefined/NaN, got: ${outboxTxt}`);

  // 4. Select approval, order (test time-travel deadline), and refund
  await selectWf("approval");
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "draft", "approval starts in draft");

  await selectWf("order");
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "created", "order starts in created");
  await page.locator('[data-testid="clock-next"]').click();
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "canceled", "order deadline time-travel settled to canceled");

  await selectWf("refund");
  assert((await page.locator('[data-testid="state-badge"]').textContent()).trim() === "requested", "refund starts in requested");

  // Regression P1-2: 5,000-byte note exceeds 4096-byte WASM scratch buffer -> clean error banner, 0 pageerrors
  await page.fill('[data-testid="note-input"]', "x".repeat(5000));
  await page.locator('[data-testid="transitions-box"] button[data-clock="0"]').first().click();
  await page.waitForSelector('[data-testid="err-banner"].show');
  const overTxt = await page.locator('[data-testid="err-banner"]').textContent();
  assert(
    overTxt.includes("4096") && overTxt.toLowerCase().includes("scratch buffer"),
    `expected 4096-byte scratch buffer error banner, got: ${overTxt}`
  );
  assert(pageErrors.length === 0, `5000-byte note must not trigger uncaught pageerror, got: ${pageErrors.join("; ")}`);
  await page.fill('[data-testid="note-input"]', "");

  // 5. Verify All 31 in WASM
  await selectWf("quotation");
  await page.locator('[data-testid="transitions-box"] [data-action="send"]').click();
  await page.locator('[data-testid="verify-all-btn"]').click();
  await page.waitForSelector('[data-testid="verify-all-badge"]');
  const badgeTxt = await page.locator('[data-testid="verify-all-badge"]').textContent();
  assert(badgeTxt.includes("31/31"), `expected 31/31 formal verification badge, got: ${badgeTxt}`);

  // 6. Arena memory map tab & 0 allocs/step
  await page.locator('[data-testid="tab-arena"]').click();
  await page.waitForSelector('[data-testid="arena-map"]');
  const allocTxt = await page.locator('[data-testid="alloc-pill"]').textContent();
  assert(allocTxt.includes("0 allocs/step"), `expected 0 allocs/step, got: ${allocTxt}`);

  // 7. Capture Desktop Dark (1440x900)
  const darkShot = resolve(outDir, "desktop-dark.png");
  await page.screenshot({ path: darkShot, fullPage: false });

  // 8. Switch to Light theme & capture Desktop Light (1440x900)
  await page.locator('[data-testid="theme-toggle"]').click();
  assert((await page.getAttribute("html", "data-theme")) === "light", "theme switched to light");
  await page.waitForTimeout(50);
  const lightShot = resolve(outDir, "desktop-light.png");
  await page.screenshot({ path: lightShot, fullPage: false });

  // Switch back to dark and test Mobile (390x844) with zero horizontal overflow
  await page.locator('[data-testid="theme-toggle"]').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(80);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflowX <= 1, `mobile viewport has horizontal overflow: ${overflowX}px`);
  const mobileShot = resolve(outDir, "mobile-dark.png");
  await page.screenshot({ path: mobileShot, fullPage: false });

  // Ensure zero "undefined" or "NaN" rendered anywhere in visible DOM
  const bodyTxt = await page.evaluate(() => document.body.innerText);
  assert(!/\bundefined\b/.test(bodyTxt), "DOM contains literal 'undefined'");
  assert(!/\bNaN\b/.test(bodyTxt), "DOM contains literal 'NaN'");

  const cspErrors = consoleErrors.filter(e => /Content Security Policy/i.test(e));
  assert(cspErrors.length === 0, `CSP console errors: ${cspErrors.join("; ")}`);
  assert(consoleErrors.length === 0, `console errors: ${consoleErrors.join("; ")}`);
  assert(pageErrors.length === 0, `page errors: ${pageErrors.join("; ")}`);
  assert(externalRequests.length === 0, `external network requests detected: ${externalRequests.join(", ")}`);

  console.log(`PASS playground verify: ${checks} checks passed, 0 console/page/CSP errors, 0 external requests.`);
  console.log(`Screenshots saved: ${darkShot}, ${lightShot}, ${mobileShot}`);
} finally {
  await browser.close();
}
