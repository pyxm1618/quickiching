import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { resolveChromeExecutable } from "./browser-runtime.mjs";

const BASE = process.env.MULTILINGUAL_TEST_BASE_URL || "http://127.0.0.1:3000";
const CANONICAL_ORIGIN = "https://www.quickiching.com";
const CHINESE_QUESTION = "这次变化中，我应该先守住什么？";

function log(message) {
  console.log(`[Multilingual Browser Gate] ${message}`);
}

async function fetchManual(path, init = {}) {
  return fetch(`${BASE}${path}`, { redirect: "manual", ...init });
}

async function expectStatus(path, expected, init = {}) {
  const response = await fetchManual(path, init);
  assert.equal(response.status, expected, `${path}: expected ${expected}, received ${response.status}`);
  return response;
}

function extractTagAttributes(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, "gi"))].map((match) => match[0]);
}

function attribute(tag, name) {
  return new RegExp(`\\b${name}=["']([^"']+)["']`, "i").exec(tag)?.[1] ?? null;
}

function normalizeAbsoluteUrl(value) {
  return new URL(value).toString();
}

function normalizeAlternateMap(values) {
  return Object.fromEntries(Object.entries(values).map(([language, url]) => [language, normalizeAbsoluteUrl(url)]));
}

function extractCanonical(html) {
  return extractTagAttributes(html, "link").find((tag) =>
    (attribute(tag, "rel") ?? "").split(/\s+/).some((value) => value.toLowerCase() === "canonical"),
  );
}

function extractTitles(html) {
  return [...html.matchAll(/<title>([^<]*)<\/title>/gi)].map((match) => match[1]);
}

function extractRobots(html) {
  return extractTagAttributes(html, "meta")
    .filter((tag) => (attribute(tag, "name") ?? "").toLowerCase() === "robots")
    .map((tag) => attribute(tag, "content") ?? "");
}

function extractOgUrls(html) {
  return extractTagAttributes(html, "meta")
    .filter((tag) => (attribute(tag, "property") ?? "").toLowerCase() === "og:url")
    .map((tag) => attribute(tag, "content") ?? "");
}

function assert404Metadata(html, { label, title, lang, bodyText }) {
  assert.deepEqual(extractTitles(html), [title], `${label}: 404 must emit exactly one exact title`);
  assert.match(html, new RegExp(`<html[^>]+lang="${lang}"`, "i"), `${label}: wrong html lang`);
  const robots = extractRobots(html);
  assert(robots.length >= 1, `${label}: 404 must emit a robots meta`);
  assert(robots.every((value) => /\bnoindex\b/i.test(value)), `${label}: every 404 robots meta must be noindex`);
  assert.deepEqual(extractCanonical(html), undefined, `${label}: 404 must not emit canonical`);
  assert.deepEqual(extractOgUrls(html), [], `${label}: 404 must not emit homepage OG URL`);
  assert(html.includes(bodyText), `${label}: 404 body language/content is wrong`);
}

function extractAlternates(html) {
  return extractTagAttributes(html, "link")
    .filter((tag) => (attribute(tag, "rel") ?? "").split(/\s+/).includes("alternate"))
    .map((tag) => ({ hreflang: attribute(tag, "hreflang"), href: attribute(tag, "href") }))
    .filter((entry) => entry.hreflang && entry.href);
}

async function verifyHttpBoundaries() {
  const redirects = [
    ["/en", "/"],
    ["/en/methods/mei-hua-yi-shu", "/methods/mei-hua-yi-shu"],
    ["/en/hexagrams/1-the-creative", "/hexagrams/1-the-creative"],
  ];
  for (const [path, destination] of redirects) {
    const response = await expectStatus(path, 308);
    const location = new URL(response.headers.get("location") ?? "", BASE);
    assert.equal(location.pathname, destination, `${path}: wrong redirect destination`);
  }

  for (const path of ["/fr", "/ja", "/zh-Hans"]) {
    await expectStatus(path, 404);
  }

  for (const path of [
    "/zh",
    "/zh/methods/three-coin",
    "/zh/methods/yarrow-stalks",
    "/zh/methods/mei-hua-yi-shu",
    "/zh/methods/manual-cast",
    "/zh/guides/how-to-ask-the-i-ching",
    "/zh/guides/changing-lines",
    "/zh/guides/primary-relating-hexagrams",
    "/zh/hexagrams",
    "/zh/hexagrams/1-the-creative",
    "/zh/hexagrams/64-before-completion",
  ]) {
    await expectStatus(path, 200);
  }

  for (const path of ["/this-page-must-not-exist", "/fr", "/de", "/zh-Hans", "/zh/does-not-exist"]) {
    await expectStatus(path, 404);
  }

  const acceptLanguage = await expectStatus("/", 200, { headers: { "accept-language": "zh-CN,zh;q=0.9" } });
  const acceptLanguageHtml = await acceptLanguage.text();
  assert.match(acceptLanguageHtml, /<html[^>]+lang="en"/i, "Accept-Language must not redirect the English homepage");

  const sitemap = await expectStatus("/sitemap.xml", 200);
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.equal(new Set(locs).size, 146, `Sitemap must contain 146 unique URLs, received ${locs.length}`);
  assert.equal(locs.filter((url) => new URL(url).pathname.startsWith("/zh")).length, 73, "Sitemap must contain exactly 73 Chinese URLs");
  assert.equal(locs.filter((url) => !new URL(url).pathname.startsWith("/zh")).length, 73, "Sitemap must retain the 73 English URLs");
  assert(locs.every((url) => url.startsWith(`${CANONICAL_ORIGIN}/`)), "Sitemap contains a non-canonical origin");
  assert(!locs.some((url) => new URL(url).pathname.startsWith("/en")), "Sitemap must not contain /en URLs");

  const metadataChecks = [
    ["/", "en", `${CANONICAL_ORIGIN}/`, "I Ching Online — Cast Your Hexagram", "I Ching Online — Free Hexagram Reading | Quick I Ching"],
    ["/methods/mei-hua-yi-shu", "en", `${CANONICAL_ORIGIN}/methods/mei-hua-yi-shu`, "Mei Hua Yi Shu", "Mei Hua Yi Shu — Free Online Casting | Quick I Ching"],
    ["/zh", "zh-Hans", `${CANONICAL_ORIGIN}/zh`, "易经在线起卦：从起卦到本卦、动爻与变卦", "易经在线起卦｜四种起卦方法与六十四卦解读 | Quick I Ching"],
    ["/zh/methods/mei-hua-yi-shu", "zh-Hans", `${CANONICAL_ORIGIN}/zh/methods/mei-hua-yi-shu`, null, "梅花易数起卦｜按数字和当地时辰起卦 | Quick I Ching"],
  ];
  for (const [path, htmlLang, canonical, requiredText, title] of metadataChecks) {
    const html = await (await expectStatus(path, 200)).text();
    assert.deepEqual(extractTitles(html), [title], `${path}: title must render exactly once without duplication`);
    assert.match(html, new RegExp(`<html[^>]+lang="${htmlLang}"`, "i"), `${path}: wrong html lang`);
    assert.equal(normalizeAbsoluteUrl(attribute(extractCanonical(html) ?? "", "href") ?? ""), normalizeAbsoluteUrl(canonical), "wrong canonical: " + path);
    const alternates = Object.fromEntries(extractAlternates(html).map((entry) => [entry.hreflang, entry.href]));
    assert.deepEqual(normalizeAlternateMap(alternates), normalizeAlternateMap({
      en: `${CANONICAL_ORIGIN}${path.startsWith("/zh") ? path.slice(3) || "/" : path}`,
      "zh-Hans": path.startsWith("/zh") ? `${CANONICAL_ORIGIN}${path}` : `${CANONICAL_ORIGIN}/zh${path === "/" ? "" : path}`,
      "x-default": `${CANONICAL_ORIGIN}${path.startsWith("/zh") ? path.slice(3) || "/" : path}`,
    }), "alternate-language links are not the equivalent route set: " + path);
    if (requiredText) assert(html.includes(requiredText), `${path}: required page text is missing from initial HTML`);
  }

  // The six casting entry pages are product surfaces, not long-form guide pages.
  for (const path of ["/", "/zh", "/methods/mei-hua-yi-shu", "/zh/methods/mei-hua-yi-shu", "/methods/manual-cast", "/zh/methods/manual-cast"]) {
    const html = await (await expectStatus(path, 200)).text();
    assert.doesNotMatch(html, /\bdata-published-casting-guide\s*=|\b(?:id|href)=["']#?casting-guide["']/i,
      `${path}: retired casting guide and jump must not be present in server HTML`);
  }

  const zhHomeHtml = await (await expectStatus("/zh", 200)).text();
  assert(zhHomeHtml.includes("data-three-coin-ritual"), "Chinese home must expose the localized single-stage Three-Coin experience");
  assert(!zhHomeHtml.includes('"@type":"FAQPage"'), "Chinese home must not retain FAQ structured data after the visible FAQ was removed");

  const chineseHomeHeaderLinks = [...zhHomeHtml.matchAll(/<header\b[\s\S]*?<\/header>/gi)][0]?.[0] ?? "";
  assert.equal((chineseHomeHeaderLinks.match(/href="\/"/g) ?? []).length, 1, "Chinese header must expose exactly one root English link");

  log("HTTP redirects, locale 404s, Accept-Language stability, 146-URL sitemap, metadata, and full Chinese canonical route set PASS");
}

function attachFailureCollectors(page) {
  const failures = { consoleErrors: [], pageErrors: [], badResponses: [] };
  page.on("console", (message) => {
    if (message.type() === "error") failures.consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => failures.pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.url().startsWith(BASE) && response.status() >= 400) {
      failures.badResponses.push(`${response.status()} ${response.url()}`);
    }
  });
  return failures;
}

async function waitForText(page, text, timeout = 20_000) {
  await page.waitForFunction((value) => document.body?.innerText.includes(value), { timeout }, text);
}

async function clickButton(page, text) {
  const clicked = await page.evaluate((wanted) => {
    const button = [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === wanted);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
    button.click();
    return true;
  }, text);
  assert(clicked, `Could not click enabled button: ${text}`);
}

async function assertNoOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert(dimensions.scrollWidth <= dimensions.clientWidth + 1, `${label}: horizontal overflow ${dimensions.scrollWidth} > ${dimensions.clientWidth}`);
}

async function fillInput(page, selector, value) {
  await page.$eval(selector, (node, nextValue) => {
    if (!(node instanceof HTMLInputElement)) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(node, nextValue);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function assertClickTargetUnobstructed(page, selector, label) {
  const hit = await page.$eval(selector, async node => {
    const root = document.documentElement;
    const previousScrollBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    node.scrollIntoView({ block: "center", inline: "center" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const top = document.elementFromPoint(x, y);
    const result = {
      x: Math.round(x),
      y: Math.round(y),
      scrollY: Math.round(window.scrollY),
      scrollHeight: root.scrollHeight,
      viewportHeight: window.innerHeight,
      targetClass: node.getAttribute("class"),
      topTag: top?.tagName ?? null,
      topClass: top?.getAttribute("class") ?? null,
      unobstructed: top === node || (top instanceof Node && node.contains(top)),
    };
    root.style.scrollBehavior = previousScrollBehavior;
    return result;
  });
  assert.equal(hit.unobstructed, true, `${label}: click target obstructed after deterministic center scroll: ${JSON.stringify(hit)}`);
}

async function switchMethodLanguage(page, language, expectedPath) {
  const selector = `header [data-language-switcher] a[lang="${language}"]`;
  const destinationCount = await page.evaluate((target) => document.querySelectorAll(target).length, selector);
  assert.equal(destinationCount, 1, "Expected one formal language destination");
  assert.equal(await page.$eval(selector, node => node.getAttribute("href")), expectedPath);
  await page.goto(`${BASE}${expectedPath}`, { waitUntil: "networkidle0", timeout: 30_000 });
  assert.equal(new URL(page.url()).pathname, expectedPath, "Formal language destination did not load");
}

async function verifyChineseReading(page, viewport) {
  const label = `${viewport.width}px Chinese Mei Hua`;
  await page.setViewport(viewport);
  await page.goto(`${BASE}/zh`, { waitUntil: "networkidle0", timeout: 30_000 });
  const chineseHomeText = await page.$eval("body", node => node.innerText);
  assert(chineseHomeText.includes("易经在线起卦：从起卦到本卦、动爻与变卦"), "Chinese home heading missing");
  for (const button of await page.$$('[aria-label="Analytics Consent"] button, [aria-label="分析工具同意设置"] button')) {
    if (await button.evaluate(node => ["拒绝", "Decline"].includes(node.textContent?.trim() ?? ""))) {
      await button.click();
      break;
    }
  }
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Analytics Consent"], [aria-label="分析工具同意设置"]'),
    { timeout: 5_000 },
  );
  await assertNoOverflow(page, `${viewport.width}px Chinese home`);
  assert.equal(await page.$$eval('header [data-language-switcher]', nodes => nodes.length), 1);
  assert.equal(await page.$$eval('header a[href="/"]', nodes => nodes.length), 1);

  await page.goto(`${BASE}/zh/methods/mei-hua-yi-shu`, { waitUntil: "networkidle0", timeout: 30_000 });
  const labelledByReferences = await page.$$eval("[aria-labelledby]", nodes => {
    const ids = new Map([...document.querySelectorAll("[id]")].map(node => [node.id, document.querySelectorAll(`#${CSS.escape(node.id)}`).length]));
    return nodes.flatMap(node => (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map(id => ({ id, count: ids.get(id) ?? 0 })));
  });
  assert(labelledByReferences.every(({ count }) => count === 1), `${label}: invalid aria-labelledby reference`);
  await page.waitForSelector("textarea[data-private-question]");
  await page.type("textarea[data-private-question]", CHINESE_QUESTION);
  await page.click(".mei-ask button[type='submit']");
  await page.waitForSelector("#mei-hua-number");
  const methodKey = "quickiching:public-v1:mei-hua-number-time-v1";
  const beforeSwitch = await page.evaluate(key => sessionStorage.getItem(key), methodKey);
  assert(beforeSwitch, "Bound method question must be persisted before switching language");
  await switchMethodLanguage(page, "en", "/methods/mei-hua-yi-shu");
  // C1: the locale switch lands on the default entry; Resume restores the exact step.
  await page.waitForSelector("[data-reading-resume-action]", { timeout: 15_000 });
  await page.click("[data-reading-resume-action]");
  await page.waitForSelector("#mei-hua-number");
  assert.equal(await page.$eval("[data-private-question] p", node => node.textContent?.trim()), CHINESE_QUESTION);
  assert.equal(await page.evaluate(key => sessionStorage.getItem(key), methodKey), beforeSwitch);
  await assertNoOverflow(page, `${label} English method`);
  await switchMethodLanguage(page, "zh-Hans", "/zh/methods/mei-hua-yi-shu");
  await page.waitForSelector("[data-reading-resume-action]", { timeout: 15_000 });
  await page.click("[data-reading-resume-action]");
  await page.waitForSelector("#mei-hua-number");
  assert.equal(await page.$eval("[data-private-question] p", node => node.textContent?.trim()), CHINESE_QUESTION);
  await fillInput(page, "#mei-hua-number", "29");
  await page.click(".mei-choose button[type='submit']");
  await page.waitForSelector(".mei-confirm-actions");
  const confirmSelector = ".mei-confirm-actions .mei-button:not(.mei-button-outline)";
  await assertClickTargetUnobstructed(page, confirmSelector, `${label} Confirm & Cast`);
  await page.click(confirmSelector);
  await page.waitForSelector("[data-result-choice]", { timeout: 30_000 });
  assert.equal(new URL(page.url()).pathname, "/zh/readings/choice", "Completed Mei Hua cast must enter the Chinese Result Choice route");
  assert.equal(await page.$("[data-completed-cast-gate]"), null, "Result Choice must appear before authentication");
  assert.equal(await page.$("[data-public-reading-result]"), null, "Result Choice must not render Free Reading content");
  assert(await page.$("[data-result-choice-free]"), "Chinese Result Choice must offer Free Reading");
  assert(await page.$("[data-result-choice-deep]"), "Chinese Result Choice must offer Deep Reading");
  const pendingPrefix = "quickiching:public-v1:pending-completed-reading:";
  const sessionId = new URL(page.url()).searchParams.get("session");
  const readPending = () => page.evaluate(({ prefix, id }) => localStorage.getItem(prefix + id), { prefix: pendingPrefix, id: sessionId });
  const completed = await readPending();
  const reading = JSON.parse(completed ?? "null");
  assert.equal(reading?.readingId, sessionId, "Pending reading must keep the exact session id");
  assert.equal(reading?.method, "mei-hua-yi-shu");
  assert.equal(reading?.question, CHINESE_QUESTION);
  assert.equal(reading?.lineValuesBottomUp?.length, 6);
  assert.equal(reading?.evidence?.calculation?.methodCalculation?.number, 29, "Mei Hua number must survive the cross-language flow");
  assert.equal(new URL(page.url()).searchParams.get("session"), reading.readingId);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("[data-result-choice]");
  assert.equal(await page.$("[data-completed-cast-gate]"), null, "Refreshed Result Choice must remain before authentication");
  assert.equal(await readPending(), completed, "Refresh changed saved reading facts");
  await assertNoOverflow(page, `${label} Result Choice`);
  log(`${label}: cross-language question/session preservation + Result Choice-before-auth PASS`);
}

async function verifyBrowserFlows() {
  const { executablePath, usingSystemChrome } = await resolveChromeExecutable(chromium);
  log(`Launching Chromium at ${executablePath}${usingSystemChrome ? " (system runner)" : " (serverless fallback)"}`);
  const browser = await puppeteer.launch({
    args: usingSystemChrome ? ["--no-sandbox", "--disable-dev-shm-usage"] : [...chromium.args, "--disable-dev-shm-usage"],
    executablePath,
    headless: true,
  });
  try {
    const missingCases = [
      ["/this-page-must-not-exist", "Page Not Found | Quick I Ching", "en", "This Path Has No Hexagram"],
      ["/fr", "Page Not Found | Quick I Ching", "en", "This Path Has No Hexagram"],
      ["/de", "Page Not Found | Quick I Ching", "en", "This Path Has No Hexagram"],
      ["/zh-Hans", "Page Not Found | Quick I Ching", "en", "This Path Has No Hexagram"],
      ["/zh/does-not-exist", "页面不存在 | Quick I Ching", "zh-Hans", "此处无卦"],
    ];
    const metadataContext = await browser.createBrowserContext();
    const metadataPage = await metadataContext.newPage();
    try {
      for (const [path, title, lang, bodyText] of missingCases) {
        const response = await metadataPage.goto(`${BASE}${path}`, { waitUntil: "networkidle0", timeout: 30_000 });
        assert.equal(response?.status(), 404, `${path}: browser navigation must remain HTTP 404`);
        assert404Metadata(await metadataPage.content(), { label: path, title, lang, bodyText });
      }
    } finally {
      await metadataContext.close();
    }
    log("Browser-rendered English/Chinese/invalid-locale 404 metadata PASS");

    for (const viewport of [
      { width: 1440, height: 1000 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
    ]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      const failures = attachFailureCollectors(page);
      try {
        await verifyChineseReading(page, viewport);
        assert.deepEqual(failures.consoleErrors, [], `${viewport.width}px console errors: ${failures.consoleErrors.join(" | ")}`);
        assert.deepEqual(failures.pageErrors, [], `${viewport.width}px page errors: ${failures.pageErrors.join(" | ")}`);
        assert.deepEqual(failures.badResponses, [], `${viewport.width}px same-origin 4xx/5xx: ${failures.badResponses.join(" | ")}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  log("Desktop, iPhone-width, Android-width Chinese flow and cross-language fact-preservation PASS");
}

await verifyHttpBoundaries();
await verifyBrowserFlows();
log("ALL MULTILINGUAL BROWSER/HTTP GATES PASS");
