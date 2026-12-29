const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

test("v2 history, page views and album changes stay separate", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-tracker-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const password = randomUUID();
  Object.assign(process.env, {
    DATA_DIR: dir, DASHBOARD_USER: "local", DASHBOARD_PASSWORD: password,
    ALLOWED_ORIGINS: "https://darkhtk.github.io", ALERT_WEBHOOK_URL: ""
  });
  fs.writeFileSync(path.join(dir, "ip-enrichment-cache.json"), JSON.stringify({
    "127.0.0.1": { normalizedIp: "127.0.0.1", isp: "Local" }
  }));
  const db = path.join(dir, "tracker.sqlite3");
  const { initializeDatabase, requestHandler } = require("../services/tracker/server");
  initializeDatabase();
  execFileSync("sqlite3", [db, `
    ALTER TABLE visits DROP COLUMN eventType;
    ALTER TABLE visits DROP COLUMN albumId;
    INSERT INTO visits(id,createdAt,path) VALUES('v2','2025-01-01T00:00:00Z','/portfolio');
  `]);
  initializeDatabase();
  const server = http.createServer(requestHandler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const headers = { authorization: "Basic " + Buffer.from("local:" + password).toString("base64") };
  const stats = async () => (await fetch(base + "/api/stats", { headers })).json();
  const post = data => fetch(base + "/track", { method: "POST", body: JSON.stringify(data) });

  assert.equal((await fetch(base + "/dashboard")).status, 401);
  assert.equal((await stats()).totals.legacyVisits, 1);
  assert.equal((await post({ path: "/portfolio", clientVersion: "site-v2" })).status, 200);
  assert.equal((await post({ eventType: "album_select", path: "/portfolio/", albumId: "bad" })).status, 400);
  assert.equal((await post({ eventType: "page_view", path: "/unrelated/" })).status, 400);

  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "en-US", reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const origin = "https://darkhtk.github.io/portfolio/";
  const sent = [];
  const accepted = [];
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  // Never contact the public site, tracker, or third-party services.
  await page.route("**/*", async route => {
    const request = route.request();
    if (request.url() === "https://semirain.synology.me/track") {
      const data = request.postDataJSON();
      sent.push(data);
      const response = await post(data);
      const result = await response.json();
      accepted.push(result);
      await route.fulfill({ status: response.status, json: result, headers: { "Access-Control-Allow-Origin": "https://darkhtk.github.io" } });
      return;
    }
    if (!request.url().startsWith(origin) || !["document", "script", "stylesheet"].includes(request.resourceType())) {
      return route.abort();
    }
    const file = new URL(request.url()).pathname.slice("/portfolio/".length).replace(/\/$/, "/index.html");
    return route.fulfill({ path: path.join(__dirname, "..", file || "index.html") });
  });
  const open = async (url, expected) => {
    await page.goto(origin + url, { waitUntil: "load" });
    if (expected) await page.evaluate(() => window.PORTFOLIO_TRACKER.send());
    assert.equal(accepted.length, expected || sent.length);
    if (!expected) assert.equal(await page.evaluate(() => Boolean(window.PORTFOLIO_TRACKER)), false);
  };
  await open("?example=hidden#sems-erp", 1);
  assert.equal(sent[0].path, "/portfolio/");
  assert.equal(sent[0].eventType, "page_view");
  await page.click('[data-project="erp"]');
  const select = async selector => {
    const response = page.waitForResponse("https://semirain.synology.me/track");
    await page.click(selector);
    await response;
  };
  await select('[data-project="luna"]');
  await select('[data-story="bim"] summary');
  await page.click('[data-story="bim"] [data-jump]');
  await open("en/index.html", 4);
  await select('[data-project="erp"]');
  await open("en/projects/sems-erp/", 6);
  await open("print/resume-en/", 7);
  await open("print/resume/", 8);
  await open("?tracker_exclude=1", 0);
  await page.click('[data-project="erp"]');
  await open("about/", 0);
  await open("?tracker_exclude=0", 9);
  assert.deepEqual(accepted.map(r => r.ok), Array(9).fill(true));
  assert.deepEqual(sent.filter(row => row.albumId).map(row => row.albumId), ["luna", "bim", "erp"]);
  assert.equal(new Set(sent.map(row => row.visitorId)).size, 1);
  assert(!JSON.stringify(sent).includes("example=hidden"));
  assert.deepEqual(errors, []);
  const summary = await stats();
  assert.deepEqual(summary.totals, { views: 6, albumSelections: 3, legacyVisits: 2, uniqueVisitors: 1, uniqueIps: 1 });
  assert.equal(summary.topPages[0].path, "/portfolio/");
  assert.equal(summary.topPages[0].views, 2);
  assert.equal(summary.topVisitors[0].views, 6);
  assert.equal(summary.albums.find(row => row.albumId === "erp").en, 1);
  assert.equal(summary.topPages.find(row => row.path === "/portfolio/print/resume/").lang, "ko");
  assert.equal(summary.dailySeries.length, 14);
  assert.equal(summary.dailySeries.at(-1).views, 6);
  assert.equal(summary.dailySeries.at(-1).albumSelections, 3);
  assert.equal((await (await fetch(base + "/health")).json()).visits, 8);

  await fetch(base + "/api/exclusions/visitor", {
    method: "POST", headers, body: JSON.stringify({ value: sent[0].visitorId })
  });
  assert.equal((await (await post(sent[1])).json()).excluded, true);
  assert.equal((await stats()).totals.albumSelections, 3);
  assert.equal((await stats()).excludedRecent[0].eventType, "album_select");
  const files = execFileSync("git", ["ls-files", "index.html", "*/index.html"], {
    cwd: path.join(__dirname, ".."), encoding: "utf8"
  }).trim().split(/\r?\n/);
  const pages = files.filter(file =>
    fs.readFileSync(path.join(__dirname, "..", file), "utf8").includes("assets/js/site.js")
  );
  for (const file of pages) {
    const res = await post({ eventType: "page_view", path: "/portfolio/" + file + "?demo=1#section" });
    assert.equal(res.status, 200, file);
  }
  const byPage = (await stats()).topPages;
  assert.equal(byPage.length, pages.length);
  assert.equal(byPage.filter(row => row.lang === "ko").length, 18);
  assert.equal(byPage.filter(row => row.lang === "en").length, 18);
  const dashboard = await (await fetch(base + "/dashboard", { headers })).text();
  const view = await browser.newPage();
  view.setDefaultTimeout(3000);
  await view.setContent(dashboard);
  assert.match(await view.locator("#day-summary").innerText(), /조회 42회 · 앨범 선택 3회/);
  await view.locator(".chart button").first().click();
  assert.match(await view.locator("#day-summary").innerText(), /조회 0회 · 앨범 선택 0회/);
  for (const width of [1440, 768, 390, 320]) {
    await view.setViewportSize({ width, height: 850 });
    for (const button of await view.locator("[data-tab-target]").all()) {
      await button.click();
      assert.equal(await button.getAttribute("aria-selected"), "true");
      assert(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth + 1));
    }
  }
});
