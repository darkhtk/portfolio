const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const childProcess = require("child_process");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "visits.jsonl");
const DB_FILE = path.join(DATA_DIR, "tracker.sqlite3");
const EXCLUDED_IPS_FILE = path.join(DATA_DIR, "excluded-ips.json");
const EXCLUDED_VISITOR_IDS_FILE = path.join(DATA_DIR, "excluded-visitor-ids.json");
const EXCLUDED_REQUESTS_FILE = path.join(DATA_DIR, "excluded-requests.jsonl");
const ENRICHMENT_CACHE_FILE = path.join(DATA_DIR, "ip-enrichment-cache.json");
const ALERT_STATE_FILE = path.join(DATA_DIR, "alert-state.json");
const ORIGIN_ALLOWLIST = (process.env.ALLOWED_ORIGINS || "https://darkhtk.github.io,https://darkhtk.github.io/portfolio")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const DASHBOARD_USER = process.env.DASHBOARD_USER || "admin";
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || "";
const TRUST_PROXY = (process.env.TRUST_PROXY || "true").toLowerCase() === "true";
const HTTPS_PORT = Number(process.env.HTTPS_PORT || "3443");
const HTTP_PORT = Number(process.env.HTTP_PORT || "3080");
const ENABLE_HTTP = (process.env.ENABLE_HTTP || "true").toLowerCase() === "true";
const SSL_KEY_PATH = process.env.SSL_KEY_PATH || "/certs/privkey.pem";
const SSL_CERT_PATH = process.env.SSL_CERT_PATH || "/certs/fullchain.pem";
const TRACKER_BASE_URL = process.env.TRACKER_BASE_URL || "";
const TRACKER_VERSION = "server-v3";
const NO_VISIT_ALERT_HOURS = Number(process.env.NO_VISIT_ALERT_HOURS || "24");
const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || "";

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, "", "utf8");
}
if (!fs.existsSync(EXCLUDED_IPS_FILE)) {
  fs.writeFileSync(EXCLUDED_IPS_FILE, "[]", "utf8");
}
if (!fs.existsSync(EXCLUDED_VISITOR_IDS_FILE)) {
  fs.writeFileSync(EXCLUDED_VISITOR_IDS_FILE, "[]", "utf8");
}
if (!fs.existsSync(EXCLUDED_REQUESTS_FILE)) {
  fs.writeFileSync(EXCLUDED_REQUESTS_FILE, "", "utf8");
}
if (!fs.existsSync(ENRICHMENT_CACHE_FILE)) {
  fs.writeFileSync(ENRICHMENT_CACHE_FILE, "{}", "utf8");
}
if (!fs.existsSync(ALERT_STATE_FILE)) {
  fs.writeFileSync(ALERT_STATE_FILE, "{}", "utf8");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 128) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

function getIp(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers["x-forwarded-for"];
    if (forwarded) {
      return forwarded.split(",")[0].trim();
    }
  }
  return req.socket.remoteAddress || "";
}

function getForwardedFor(req) {
  return String(req.headers["x-forwarded-for"] || "").trim();
}

function getSocketIp(req) {
  return String(req.socket.remoteAddress || "").trim();
}

function normalizeIp(ip) {
  const value = String(ip || "").trim();
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

function corsHeaders(origin) {
  const allowOrigin = ORIGIN_ALLOWLIST.includes(origin) ? origin : ORIGIN_ALLOWLIST[0] || "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function isAllowedOrigin(origin) {
  return !origin || ORIGIN_ALLOWLIST.includes(origin);
}

function json(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function text(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    ...extraHeaders
  });
  res.end(payload);
}

function html(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    ...extraHeaders
  });
  res.end(payload);
}

function parseAuth(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const index = decoded.indexOf(":");
  if (index < 0) return null;
  return {
    user: decoded.slice(0, index),
    password: decoded.slice(index + 1)
  };
}

function requireAuth(req, res) {
  const auth = parseAuth(req);
  if (!auth || auth.user !== DASHBOARD_USER || auth.password !== DASHBOARD_PASSWORD) {
    res.writeHead(401, {
      "WWW-Authenticate": 'Basic realm="portfolio-tracker"',
      "Content-Type": "text/plain; charset=utf-8"
    });
    res.end("인증이 필요합니다");
    return false;
  }
  return true;
}

function loadJsonLines(filePath) {
  const raw = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runSql(sql) {
  const result = childProcess.spawnSync("sqlite3", [DB_FILE], {
    input: sql,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 8
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "sqlite3 failed");
  }
  return result.stdout || "";
}

function querySql(sql) {
  const result = childProcess.spawnSync("sqlite3", ["-json", DB_FILE, sql], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 16
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "sqlite3 query failed");
  }
  const output = String(result.stdout || "").trim();
  return output ? JSON.parse(output) : [];
}

function tableColumns(tableName) {
  return querySql(`PRAGMA table_info(${tableName});`).map((row) => row.name);
}

function ensureColumn(tableName, columnName, definition) {
  if (!tableColumns(tableName).includes(columnName)) {
    runSql(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition};`);
  }
}

function initializeDatabase() {
  runSql(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      createdAt TEXT NOT NULL,
      ip TEXT,
      rawIp TEXT,
      forwardedFor TEXT,
      socketIp TEXT,
      path TEXT,
      title TEXT,
      referrer TEXT,
      userAgent TEXT,
      visitorId TEXT,
      screen TEXT,
      language TEXT,
      timezone TEXT,
      testId TEXT,
      reason TEXT,
      clientVersion TEXT
    );
    CREATE TABLE IF NOT EXISTS excluded_requests (
      id TEXT PRIMARY KEY,
      createdAt TEXT NOT NULL,
      ip TEXT,
      rawIp TEXT,
      forwardedFor TEXT,
      socketIp TEXT,
      path TEXT,
      title TEXT,
      referrer TEXT,
      userAgent TEXT,
      visitorId TEXT,
      screen TEXT,
      language TEXT,
      timezone TEXT,
      testId TEXT,
      reason TEXT,
      clientVersion TEXT,
      excludedBy TEXT,
      excludedValue TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_visits_createdAt ON visits(createdAt DESC);
    CREATE INDEX IF NOT EXISTS idx_visits_path ON visits(path);
    CREATE INDEX IF NOT EXISTS idx_visits_ip ON visits(ip);
    CREATE INDEX IF NOT EXISTS idx_visits_visitorId ON visits(visitorId);
    CREATE INDEX IF NOT EXISTS idx_excluded_createdAt ON excluded_requests(createdAt DESC);
  `);

  ["rawIp", "forwardedFor", "socketIp", "testId", "reason", "clientVersion", "eventType", "albumId"].forEach((column) => {
    ensureColumn("visits", column, "TEXT");
    ensureColumn("excluded_requests", column, "TEXT");
  });
  ensureColumn("excluded_requests", "excludedBy", "TEXT");
  ensureColumn("excluded_requests", "excludedValue", "TEXT");

  migrateJsonLinesToSqlite();
}

function insertInto(tableName, entry) {
  const columns = [
    "id", "createdAt", "ip", "rawIp", "forwardedFor", "socketIp", "path", "title", "referrer",
    "userAgent", "visitorId", "screen", "language", "timezone", "testId", "reason", "clientVersion",
    "eventType", "albumId"
  ];
  if (tableName === "excluded_requests") columns.push("excludedBy", "excludedValue");
  const values = columns.map((column) => sqlValue(entry[column] || ""));
  runSql(`INSERT OR IGNORE INTO ${tableName} (${columns.join(",")}) VALUES (${values.join(",")});`);
}

function migrateJsonLinesToSqlite() {
  const visitCount = Number(querySql("SELECT COUNT(*) AS count FROM visits;")[0]?.count || 0);
  if (visitCount === 0) {
    loadJsonLines(DATA_FILE).forEach((visit) => insertInto("visits", visit));
  }

  const excludedCount = Number(querySql("SELECT COUNT(*) AS count FROM excluded_requests;")[0]?.count || 0);
  if (excludedCount === 0) {
    loadJsonLines(EXCLUDED_REQUESTS_FILE).forEach((entry) => insertInto("excluded_requests", entry));
  }
}

function loadExcludedRequests() {
  return querySql("SELECT * FROM excluded_requests ORDER BY datetime(createdAt) DESC, rowid DESC LIMIT 50;");
}

function getVisitStats() {
  const row = querySql(`
    SELECT
      COUNT(*) AS visits,
      MAX(createdAt) AS lastVisitAt,
      CAST((julianday('now') - julianday(MAX(createdAt))) * 24 AS REAL) AS hoursSinceLastVisit
    FROM visits WHERE COALESCE(eventType, '') <> 'album_select';
  `)[0] || {};
  const visits = Number(row.visits || 0);
  const hoursSinceLastVisit = row.hoursSinceLastVisit === null || row.hoursSinceLastVisit === undefined
    ? null
    : Number(row.hoursSinceLastVisit);
  const alertState = loadAlertState();
  const lastResetAt = alertState.lastResetAt || "";
  const resetTime = lastResetAt ? Date.parse(lastResetAt) : NaN;
  const hoursSinceReset = Number.isFinite(resetTime)
    ? (Date.now() - resetTime) / 36e5
    : null;
  const stale = visits
    ? hoursSinceLastVisit !== null && hoursSinceLastVisit >= NO_VISIT_ALERT_HOURS
    : hoursSinceReset === null || hoursSinceReset >= NO_VISIT_ALERT_HOURS;
  return {
    visits,
    lastVisitAt: row.lastVisitAt || "",
    hoursSinceLastVisit,
    lastResetAt,
    hoursSinceReset,
    stale
  };
}

function loadAlertState() {
  try {
    return JSON.parse(fs.readFileSync(ALERT_STATE_FILE, "utf8"));
  } catch (error) {
    return {};
  }
}

function saveAlertState(state) {
  fs.writeFileSync(ALERT_STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

async function maybeSendNoVisitAlert(stats) {
  const state = loadAlertState();
  const result = {
    configured: Boolean(ALERT_WEBHOOK_URL),
    stale: stats.stale,
    lastAlertAt: state.lastNoVisitAlertAt || "",
    sent: false
  };

  if (!stats.stale) {
    if (state.lastNoVisitAlertAt) {
      saveAlertState({ ...state, lastRecoveredAt: new Date().toISOString() });
    }
    return result;
  }

  if (!ALERT_WEBHOOK_URL) return result;

  const now = Date.now();
  const lastAlertAt = state.lastNoVisitAlertAt ? Date.parse(state.lastNoVisitAlertAt) : 0;
  if (lastAlertAt && now - lastAlertAt < 24 * 60 * 60 * 1000) return result;

  const message = [
    "포트폴리오 방문 추적 경고",
    `${NO_VISIT_ALERT_HOURS}시간 이상 새 방문 기록이 없습니다.`,
    `마지막 방문: ${stats.lastVisitAt || "없음"}`,
    `총 방문 기록: ${stats.visits}`
  ].join("\n");

  try {
    const response = await fetch(ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: message, message, stats })
    });
    if (response.ok) {
      const sentAt = new Date().toISOString();
      saveAlertState({ ...state, lastNoVisitAlertAt: sentAt });
      result.lastAlertAt = sentAt;
      result.sent = true;
    }
  } catch (error) {}

  return result;
}

function loadList(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    return [];
  }
}

function saveList(filePath, values) {
  const uniqueValues = [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))].sort();
  fs.writeFileSync(filePath, JSON.stringify(uniqueValues, null, 2), "utf8");
  return uniqueValues;
}

function loadExclusions() {
  return {
    excludedIps: loadList(EXCLUDED_IPS_FILE),
    excludedVisitorIds: loadList(EXCLUDED_VISITOR_IDS_FILE)
  };
}

function loadEnrichmentCache() {
  try {
    return JSON.parse(fs.readFileSync(ENRICHMENT_CACHE_FILE, "utf8"));
  } catch (error) {
    return {};
  }
}

function saveEnrichmentCache(cache) {
  fs.writeFileSync(ENRICHMENT_CACHE_FILE, JSON.stringify(cache, null, 2), "utf8");
}

const enrichmentQueue = new Set();
let enrichmentWorkerRunning = false;

async function enrichIp(ip) {
  const normalizedIp = normalizeIp(ip);
  if (!normalizedIp) {
    return {
      normalizedIp: "",
      reverseDns: "",
      asn: "",
      isp: "",
      organization: "",
      country: "",
      region: "",
      city: "",
      hosting: false,
      proxy: false,
      mobile: false
    };
  }

  const cache = loadEnrichmentCache();
  if (cache[normalizedIp]) {
    return cache[normalizedIp];
  }

  let asn = "";
  let isp = "";
  let organization = "";
  let country = "";
  let region = "";
  let city = "";
  let reverseDns = "";
  let hosting = false;
  let proxy = false;
  let mobile = false;

  try {
    const response = await fetch(`http://ip-api.com/json/${encodeURIComponent(normalizedIp)}?fields=status,message,country,regionName,city,isp,org,as,reverse,mobile,proxy,hosting,query`);
    if (response.ok) {
      const payload = await response.json();
      if (payload && payload.status === "success") {
        reverseDns = payload.reverse || "";
        asn = payload.as || "";
        isp = payload.isp || "";
        organization = payload.org || "";
        country = payload.country || "";
        region = payload.regionName || "";
        city = payload.city || "";
        hosting = Boolean(payload.hosting);
        proxy = Boolean(payload.proxy);
        mobile = Boolean(payload.mobile);
      }
    }
  } catch (error) {}

  const enriched = {
    normalizedIp,
    reverseDns,
    asn,
    isp,
    organization,
    country,
    region,
    city,
    hosting,
    proxy,
    mobile
  };

  cache[normalizedIp] = enriched;
  saveEnrichmentCache(cache);
  return enriched;
}

function getCachedEnrichment(ip) {
  const normalizedIp = normalizeIp(ip);
  if (!normalizedIp) {
    return {
      normalizedIp: "",
      reverseDns: "",
      asn: "",
      isp: "",
      organization: "",
      country: "",
      region: "",
      city: "",
      hosting: false,
      proxy: false,
      mobile: false
    };
  }

  const cache = loadEnrichmentCache();
  return cache[normalizedIp] || {
    normalizedIp,
    reverseDns: "",
    asn: "",
    isp: "",
    organization: "",
    country: "",
    region: "",
    city: "",
    hosting: false,
    proxy: false,
    mobile: false
  };
}

function queueEnrichment(ip) {
  const normalizedIp = normalizeIp(ip);
  if (!normalizedIp) return;

  const cache = loadEnrichmentCache();
  if (cache[normalizedIp]) return;
  if (enrichmentQueue.has(normalizedIp)) return;

  enrichmentQueue.add(normalizedIp);
  runEnrichmentWorker();
}

async function runEnrichmentWorker() {
  if (enrichmentWorkerRunning) return;
  enrichmentWorkerRunning = true;

  try {
    while (enrichmentQueue.size > 0) {
      const [nextIp] = enrichmentQueue;
      enrichmentQueue.delete(nextIp);
      try {
        await enrichIp(nextIp);
      } catch (error) {}
    }
  } finally {
    enrichmentWorkerRunning = false;
    if (enrichmentQueue.size > 0) {
      setImmediate(runEnrichmentWorker);
    }
  }
}

const ALBUMS = new Map([
  ["bim", "WatchBIM"],
  ["godeok", "고덕강일 3단지"],
  ["erp", "모터 제조 ERP"],
  ["luna", "Oracluna"]
]);

const PAGES = new Map();
function addPage(slug, name, lang) {
  PAGES.set("/portfolio/" + slug, { name, lang });
}
for (const [slug, name] of Object.entries({
  "": "홈",
  "projects/": "프로젝트",
  "projects/watchbim/": "WatchBIM",
  "projects/godeok-gangil-3d/": "고덕강일 3단지",
  "projects/sems-erp/": "모터 제조 ERP",
  "projects/neostalgia/": "Neostalgia",
  "projects/dxcenter/": "DXCenter",
  "projects/vr-robot/": "VR 로봇",
  "projects/vr-simulators/": "VR 시뮬레이터",
  "ai-systems/": "AI",
  "ai-systems/deskrelay/": "DeskRelay",
  "ai-systems/genworld-ollama/": "GenWorld + Ollama",
  "ai-systems/ops-cure/": "Ops-Cure",
  "ai-systems/oracluna-tarot/": "Oracluna",
  "engineering/": "기술 노트",
  "about/": "프로필"
})) {
  addPage(slug, name, "ko");
  addPage("en/" + slug, name, "en");
}
addPage("print/resume/", "이력서", "ko");
addPage("print/resume-en/", "이력서", "en");
addPage("print/ko-portfolio/", "인쇄용 포트폴리오", "ko");
addPage("print/portfolio/", "인쇄용 포트폴리오", "en");

function trackingFields(payload) {
  // site-v2 sent the same path for every document. It is not a home page view.
  if (payload.eventType == null) return { eventType: "legacy", path: "/portfolio", albumId: "" };
  const path = String(payload.path || "").split(/[?#]/, 1)[0]
    .replace(/\/index\.html$/, "/").replace(/\/*$/, "/");
  if (!PAGES.has(path)) throw new Error("Unknown portfolio page");
  if (payload.eventType === "page_view") return { eventType: "page_view", path, albumId: "" };
  if (payload.eventType === "album_select" && ALBUMS.has(payload.albumId)
      && (path === "/portfolio/" || path === "/portfolio/en/")) {
    return { eventType: "album_select", path, albumId: payload.albumId };
  }
  throw new Error("Unknown portfolio event");
}

function summarizeVisits() {
  // Aggregate in SQLite so the dashboard never loads the complete visit history into Node.
  const totals = querySql(`
    SELECT COUNT(*) FILTER (WHERE eventType = 'page_view') AS views,
           COUNT(*) FILTER (WHERE eventType = 'album_select') AS albumSelections,
           COUNT(*) FILTER (WHERE COALESCE(eventType, '') NOT IN ('page_view', 'album_select')) AS legacyVisits,
           COUNT(DISTINCT NULLIF(ip, '')) FILTER (WHERE eventType = 'page_view') AS uniqueIps,
           COUNT(DISTINCT NULLIF(visitorId, '')) FILTER (WHERE eventType = 'page_view') AS uniqueVisitors
    FROM visits;`)[0];
  const topPages = querySql(`
    SELECT path, COUNT(*) AS views FROM visits WHERE eventType = 'page_view'
    GROUP BY path ORDER BY views DESC, path;`).map(row => ({ ...row, ...PAGES.get(row.path) }));
  const counts = querySql(`
    SELECT albumId, COUNT(*) AS selections,
           COUNT(*) FILTER (WHERE path = '/portfolio/') AS ko,
           COUNT(*) FILTER (WHERE path = '/portfolio/en/') AS en
    FROM visits WHERE eventType = 'album_select' GROUP BY albumId;`);
  const albums = Array.from(ALBUMS, ([albumId, name]) => ({
    albumId, name, selections: 0, ko: 0, en: 0, ...counts.find(row => row.albumId === albumId)
  })).sort((a, b) => b.selections - a.selections);
  const dailySeries = querySql(`
    WITH RECURSIVE days(day) AS (
      SELECT date('now', '+9 hours', '-13 days')
      UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < date('now', '+9 hours')
    ), activity AS (
      SELECT date(createdAt, '+9 hours') AS day,
             COUNT(*) FILTER (WHERE eventType = 'page_view') AS views,
             COUNT(*) FILTER (WHERE eventType = 'album_select') AS albumSelections
      FROM visits WHERE createdAt >= strftime('%Y-%m-%dT%H:%M:%S', 'now', '+9 hours', 'start of day', '-13 days', '-9 hours')
      GROUP BY day
    )
    SELECT day AS date, COALESCE(views, 0) AS views, COALESCE(albumSelections, 0) AS albumSelections
    FROM days LEFT JOIN activity USING (day) ORDER BY day;`);

  const topIps = querySql(`
    SELECT ip, COUNT(*) AS views FROM visits WHERE eventType = 'page_view' AND ip <> ''
    GROUP BY ip ORDER BY views DESC LIMIT 20;`);
  const topVisitors = querySql(`
    SELECT visitorId, COUNT(*) AS views FROM visits WHERE eventType = 'page_view' AND visitorId <> ''
    GROUP BY visitorId ORDER BY views DESC LIMIT 20;`);
  const recent = querySql("SELECT * FROM visits ORDER BY createdAt DESC, rowid DESC LIMIT 50;");
  const enrichments = new Map();
  for (const { ip } of [...topIps, ...recent]) {
    if (!ip || enrichments.has(ip)) continue;
    const data = getCachedEnrichment(ip);
    enrichments.set(ip, data);
    if (!data.asn && !data.isp && !data.organization && !data.country && !data.reverseDns) queueEnrichment(ip);
  }
  function withNetwork(row) {
    return { ...row, enrichment: enrichments.get(row.ip) || {} };
  }
  return {
    totals, topPages, albums, dailySeries, topVisitors,
    topIps: topIps.map(withNetwork),
    recent: recent.map(withNetwork),
    excludedRecent: loadExcludedRequests(),
    exclusions: loadExclusions()
  };
}

function classifyNetwork(enrichment) {
  const source = `${enrichment.asn || ""} ${enrichment.isp || ""} ${enrichment.organization || ""} ${enrichment.reverseDns || ""}`.toLowerCase();
  if (!source.trim()) {
    return { label: "미확인", tone: "neutral" };
  }
  if (/(amazon|aws|google|gcp|azure|microsoft|oracle cloud|digitalocean|cloudflare|linode|vultr|ovh)/.test(source)) {
    return { label: "클라우드", tone: "cloud" };
  }
  if (/(kt|korea telecom|sk broadband|skb|lg u\+|lgu\+|uplus|kornet)/.test(source)) {
    return { label: "통신망", tone: "isp" };
  }
  if (/(university|college|school|edu|ac\.kr|go\.kr|or\.kr|research|hospital)/.test(source)) {
    return { label: "기관", tone: "org" };
  }
  if (/(corp|co\., ltd|inc|ltd|company|enterprise|group)/.test(source)) {
    return { label: "기업", tone: "company" };
  }
  return { label: "기타", tone: "neutral" };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const dashboardCss = fs.readFileSync(path.join(__dirname, "dashboard.css"), "utf8");
const koreaTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function dashboardTemplate(summary) {
  const fmt = value => value.toLocaleString("ko-KR");
  const metric = (key, label) => `
    <div data-metric="${key}"><dt>${label}</dt><dd>${fmt(summary.totals[key])}</dd></div>`;
  const listRows = (items, render, colspan = 3) =>
    items.length ? items.map(render).join("") :
      `<tr><td colspan="${colspan}" class="empty-cell">아직 기록이 없습니다.</td></tr>`;
  function time(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : koreaTime.format(date);
  }
  function describe(item) {
    const page = PAGES.get(item.path);
    if (!page || !["album_select", "page_view"].includes(item.eventType)) return "이전 방문 기록";
    const label = item.eventType === "album_select" ? "앨범 선택 · " + ALBUMS.get(item.albumId) : "조회 · " + page.name;
    return `<span class="lang">${page.lang.toUpperCase()}</span> ${escapeHtml(label)}`;
  }

  const peak = Math.max(1, ...summary.dailySeries.flatMap(day => [day.views, day.albumSelections]));
  const bar = value => `<i style="height:${value / peak * 100}%">${value ? `<b>${fmt(value)}</b>` : ""}</i>`;
  const graph = summary.dailySeries.map(({date, views, albumSelections}) => {
    const hint = `${date} · 조회 ${fmt(views)}회 · 앨범 선택 ${fmt(albumSelections)}회`;
    return `<li><button type="button" aria-label="${hint}" aria-pressed="false">
      <span class="bars" aria-hidden="true">${bar(views)}${bar(albumSelections)}</span>
      <time datetime="${date}">${date.slice(5).replace("-", "/")}</time>
    </button></li>`;
  }).join("");
  const albumRows = summary.albums.map(({albumId, name, ko, en, selections}) => `
    <li data-album="${albumId}">
      <div class="album-title"><strong>${name}</strong><b>${fmt(selections)}회</b></div>
      <div class="album-detail">
        <span class="meter"><i style="width:${100 * selections / (summary.totals.albumSelections || 1)}%"></i></span>
        <span>KO ${fmt(ko)} <span class="divider">/</span> EN ${fmt(en)}</span>
      </div>
    </li>`).join("");

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>방문 통계 | 홍대기 포트폴리오</title>
  <style>${dashboardCss}</style>
</head>
<body>
  <header>
    <div class="wrap mast">
      <div class="brand"><i aria-hidden="true"></i>홍대기 <span>Portfolio</span></div>
      <a href="https://darkhtk.github.io/portfolio/" target="_blank" rel="noreferrer">포트폴리오 열기 ↗</a>
    </div>
  </header>
  <main class="wrap">
    <section class="heading">
      <h1>방문 통계</h1>
      <div class="toolbar"><time>${time(Date.now())} KST</time><button class="button secondary" type="button" onclick="refreshStats()">새로고침</button></div>
    </section>
    <dl class="metrics" aria-label="페이지별 집계 시작 이후 누적">
      ${metric("views", "페이지 조회")}
      ${metric("albumSelections", "앨범 선택")}
      ${metric("uniqueVisitors", "고유 방문자 ID")}
      ${metric("uniqueIps", "고유 IP")}
    </dl>
    <section class="activity">
      <div>
        <div class="panel-head">
          <h2>최근 14일</h2>
          <div class="legend"><span>페이지 조회</span><span>앨범 선택</span></div>
        </div>
        <ol class="chart${peak >= 100 ? " dense" : ""}">${graph}</ol>
        <output id="day-summary" aria-live="polite"></output>
      </div>
      <div>
        <div class="panel-head"><h2>프로젝트 앨범</h2><span class="muted">누적 선택</span></div>
        <ol class="albums">${albumRows}</ol>
      </div>
    </section>

    <section class="panel-grid">
      <article class="panel analysis-panel">
        <div class="panel-head">
          <h2>방문 분석</h2>
          <span class="muted" title="페이지와 앨범 집계에서 제외한 예전 기록">이전 방문 기록 ${fmt(summary.totals.legacyVisits)}건</span>
        </div>
        <div class="tabs" role="tablist" aria-label="방문 분석">
          <button class="tab-button active" type="button" role="tab" aria-selected="true" data-tab-group="overview" data-tab-target="top-pages">페이지별 조회</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="overview" data-tab-target="recent-visits">최근 활동</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="overview" data-tab-target="top-ips">공개 IP</button>
        </div>
        <div class="analysis-content">
          <div class="tab-panel active" data-tab-group-panel="overview" data-tab-panel="top-pages">
            <table class="pages">
              <thead><tr><th>페이지</th><th>언어</th><th>조회수</th></tr></thead>
              <tbody>
                ${listRows(summary.topPages, item => `
                  <tr>
                    <td><strong>${escapeHtml(item.name || item.path)}</strong><span class="path">${escapeHtml(item.path)}</span></td>
                    <td><span class="lang">${escapeHtml(item.lang?.toUpperCase() || "-")}</span></td>
                    <td>${fmt(item.views)}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>

          <div class="tab-panel" data-tab-group-panel="overview" data-tab-panel="top-ips">
            <table>
              <thead><tr><th>IP</th><th>네트워크</th><th>조회수</th></tr></thead>
              <tbody>
                ${listRows(summary.topIps, (item) => `
                  ${(() => {
                    const badge = classifyNetwork(item.enrichment || {});
                    const location = [
                      item.enrichment.country,
                      item.enrichment.region,
                      item.enrichment.city
                    ].filter(Boolean).join(" / ");
                    const flags = [
                      item.enrichment.hosting ? "hosting" : "",
                      item.enrichment.proxy ? "proxy" : "",
                      item.enrichment.mobile ? "mobile" : ""
                    ].filter(Boolean);
                    return `
                  <tr>
                    <td class="mono">${escapeHtml(item.enrichment.normalizedIp || item.ip)}</td>
                    <td class="network-cell">
                      <div class="badge ${escapeHtml(badge.tone)}">${escapeHtml(badge.label)}</div>
                      <div>${escapeHtml(item.enrichment.organization || item.enrichment.isp || item.enrichment.reverseDns || "-")}</div>
                      <div class="muted">${escapeHtml(item.enrichment.asn || "-")}</div>
                      <div class="muted">${escapeHtml(item.enrichment.reverseDns || item.enrichment.isp || "-")}</div>
                      <div class="muted">${escapeHtml(location || "-")}</div>
                      ${flags.length ? `<div class="meta-badges">${flags.map((flag) => `<span class="meta-chip">${escapeHtml(flag)}</span>`).join("")}</div>` : ""}
                    </td>
                    <td>${escapeHtml(item.views)}</td>
                  </tr>
                `;
                  })()}
                `, 3)}
              </tbody>
            </table>
          </div>

          <div class="tab-panel" data-tab-group-panel="overview" data-tab-panel="recent-visits">
            <table>
              <thead><tr><th>시간 (KST)</th><th>활동</th><th>IP</th><th>네트워크</th></tr></thead>
              <tbody>
                ${listRows(summary.recent, (item) => `
                  ${(() => {
                    const badge = classifyNetwork(item.enrichment || {});
                    return `
                  <tr>
                    <td>${time(item.createdAt)}</td>
                    <td>${describe(item)}</td>
                    <td class="mono">${escapeHtml(item.enrichment.normalizedIp || item.ip)}</td>
                    <td class="network-cell">
                      <div class="badge ${escapeHtml(badge.tone)}">${escapeHtml(badge.label)}</div>
                      <div>${escapeHtml(item.enrichment.reverseDns || item.enrichment.isp || item.enrichment.organization || "-")}</div>
                      <div class="muted">${escapeHtml([item.enrichment.asn, item.enrichment.country, item.enrichment.city].filter(Boolean).join(" / ") || "-")}</div>
                    </td>
                  </tr>
                `;
                  })()}
                `, 4)}
              </tbody>
            </table>
          </div>
        </div>
      </article>
    </section>

    <section class="panel-grid">
      <article class="panel span-12">
        <div class="panel-head">
          <h2>방문자 관리</h2>
        </div>
        <div class="tabs" role="tablist" aria-label="방문자 관리 탭">
          <button class="tab-button active" type="button" role="tab" aria-selected="true" data-tab-group="details" data-tab-target="top-visitors">방문자 ID</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="details" data-tab-target="excluded-ips">제외된 IP</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="details" data-tab-target="excluded-visitors">제외된 방문자 ID</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="details" data-tab-target="raw-ip-log">원본 IP 로그</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="details" data-tab-target="excluded-request-log">제외 요청 로그</button>
          <button class="tab-button" type="button" role="tab" aria-selected="false" data-tab-group="details" data-tab-target="settings">설정</button>
        </div>

        <div class="tab-panel active" data-tab-group-panel="details" data-tab-panel="top-visitors">
          <table>
            <thead><tr><th>방문자 ID</th><th>조회수</th></tr></thead>
            <tbody>
              ${listRows(summary.topVisitors, (item) => `
                <tr>
                  <td class="mono">${escapeHtml(item.visitorId)}</td>
                  <td>${escapeHtml(item.views)}</td>
                </tr>
              `, 2)}
            </tbody>
          </table>
        </div>

        <div class="tab-panel" data-tab-group-panel="details" data-tab-panel="excluded-ips">
          <div>
            ${summary.exclusions.excludedIps.length
              ? summary.exclusions.excludedIps.map((ip) => `
                  <span class="pill mono">
                    ${escapeHtml(ip)}
                    <button class="inline-button" type="button" data-value="${escapeHtml(ip)}" onclick="removeExcludedIp(this.dataset.value)">삭제</button>
                  </span>
                `).join("")
              : '<div class="empty-cell">제외된 IP가 없습니다.</div>'}
          </div>
        </div>

        <div class="tab-panel" data-tab-group-panel="details" data-tab-panel="excluded-visitors">
          <div>
            ${summary.exclusions.excludedVisitorIds.length
              ? summary.exclusions.excludedVisitorIds.map((visitorId) => `
                  <span class="pill mono">
                    ${escapeHtml(visitorId)}
                    <button class="inline-button" type="button" data-value="${escapeHtml(visitorId)}" onclick="removeExcludedVisitor(this.dataset.value)">삭제</button>
                  </span>
                `).join("")
              : '<div class="empty-cell">제외된 방문자 ID가 없습니다.</div>'}
          </div>
        </div>

        <div class="tab-panel" data-tab-group-panel="details" data-tab-panel="raw-ip-log">
          <table>
            <thead><tr><th>시간</th><th>경로</th><th>원본 IP</th><th>전달된 IP</th><th>소켓 IP</th></tr></thead>
            <tbody>
              ${listRows(summary.recent, (item) => `
                <tr>
                  <td>${time(item.createdAt)}</td>
                  <td class="mono">${escapeHtml(item.path)}</td>
                  <td class="mono">${escapeHtml(item.rawIp || item.ip || "-")}</td>
                  <td class="mono">${escapeHtml(item.forwardedFor || "-")}</td>
                  <td class="mono">${escapeHtml(item.socketIp || "-")}</td>
                </tr>
              `, 5)}
            </tbody>
          </table>
          <p class="footer">집계와 제외 판정에는 정규화된 IP를 사용합니다. 이 패널은 추적 서버가 요청에서 받은 원본 값을 보여줍니다.</p>
        </div>

        <div class="tab-panel" data-tab-group-panel="details" data-tab-panel="excluded-request-log">
          <div class="toolbar">
            <button class="button danger" type="button" onclick="clearExcludedRequestLog()">제외 요청 로그 삭제</button>
          </div>
          <table>
            <thead><tr><th>시간</th><th>경로</th><th>제외 기준</th><th>값</th><th>원본 IP</th><th>전달된 IP</th><th>소켓 IP</th></tr></thead>
            <tbody>
              ${listRows(summary.excludedRecent || [], (item) => `
                <tr>
                  <td>${time(item.createdAt)}</td>
                  <td class="mono">${escapeHtml(item.path || "-")}</td>
                  <td>${escapeHtml(item.excludedBy || "-")}</td>
                  <td class="mono">${escapeHtml(item.excludedValue || "-")}</td>
                  <td class="mono">${escapeHtml(item.rawIp || item.ip || "-")}</td>
                  <td class="mono">${escapeHtml(item.forwardedFor || "-")}</td>
                  <td class="mono">${escapeHtml(item.socketIp || "-")}</td>
                </tr>
              `, 7)}
            </tbody>
          </table>
          <p class="footer">이 패널은 추적 서버에는 도달했지만 제외 규칙과 일치해 집계되지 않은 요청을 보여줍니다. 최근 ${escapeHtml((summary.excludedRecent || []).length)}건만 표시합니다.</p>
        </div>

        <div class="tab-panel" data-tab-group-panel="details" data-tab-panel="settings">
          ${TRACKER_BASE_URL ? `<p class="footer">추적 서버 · ${escapeHtml(TRACKER_BASE_URL)}</p>` : ""}
          <div class="actions">
            <div class="stack">
              <h3>현재 공개 IP 제외</h3>
              <p class="muted">현재 사용 중인 네트워크를 집계에서 빼고 싶을 때만 사용하세요. 같은 공개 IP 뒤에 있는 다른 방문까지 함께 숨겨질 수 있습니다.</p>
              <div class="toolbar">
                <button class="button danger" type="button" onclick="excludeCurrentIp()">현재 IP 제외</button>
                <button class="button secondary" type="button" onclick="refreshStats()">새로고침</button>
              </div>
            </div>
            <div class="stack">
              <h3>제외 IP 추가</h3>
              <input id="ip-input" class="field" type="text" placeholder="예: 192.0.2.1">
              <button class="button" type="button" onclick="addExcludedIp()">IP 추가</button>
            </div>
            <div class="stack">
              <h3>제외 방문자 ID 추가</h3>
              <input id="visitor-input" class="field" type="text" placeholder="portfolio_tracker_visitor_id">
              <button class="button" type="button" onclick="addExcludedVisitor()">방문자 ID 추가</button>
              <p class="muted">포트폴리오 사이트에서 <code>?tracker_exclude=1</code>을 붙이면 해당 브라우저를 추적 제외할 수 있습니다. 다시 켜려면 <code>?tracker_exclude=0</code>을 사용하세요.</p>
            </div>
            <div class="stack">
              <h3>기록 초기화</h3>
              <p class="muted">조회, 앨범 선택, 이전 기록과 제외 요청 로그가 삭제됩니다. 제외 설정은 유지됩니다.</p>
              <button class="button danger" type="button" onclick="resetRecords()">기록 초기화</button>
            </div>
          </div>
        </div>
      </article>
    </section>

    <p class="footer">공개 IP는 네트워크 수준의 단서일 뿐입니다. NAT, VPN, 모바일망, 프라이빗 릴레이 서비스 때문에 여러 사람이 같은 주소로 합쳐지거나 실제 사람이 가려질 수 있습니다.</p>
  </main>
  <script>
    async function request(path, options) {
      const response = await fetch(path, Object.assign({
        headers: { "Content-Type": "application/json" }
      }, options || {}));
      if (!response.ok) {
        throw new Error(await response.text());
      }
      return response.json();
    }

    async function refreshStats() {
      location.reload();
    }

    async function excludeCurrentIp() {
      const payload = await request('/api/exclusions/current-ip', {
        method: 'POST'
      });
      alert('현재 공개 IP를 제외했습니다: ' + payload.value);
      refreshStats();
    }

    async function addExcludedIp() {
      const value = document.getElementById('ip-input').value.trim();
      if (!value) return;
      await request('/api/exclusions/ip', {
        method: 'POST',
        body: JSON.stringify({ value: value })
      });
      refreshStats();
    }

    async function addExcludedVisitor() {
      const value = document.getElementById('visitor-input').value.trim();
      if (!value) return;
      await request('/api/exclusions/visitor', {
        method: 'POST',
        body: JSON.stringify({ value: value })
      });
      refreshStats();
    }

    async function removeExcludedIp(value) {
      await request('/api/exclusions/ip', {
        method: 'DELETE',
        body: JSON.stringify({ value: value })
      });
      refreshStats();
    }

    async function removeExcludedVisitor(value) {
      await request('/api/exclusions/visitor', {
        method: 'DELETE',
        body: JSON.stringify({ value: value })
      });
      refreshStats();
    }

    async function resetRecords() {
      if (!confirm("방문 기록과 앨범 선택, 제외 요청 로그를 모두 삭제할까요? 되돌릴 수 없습니다.")) return;
      const payload = await request('/api/records/reset', {
        method: 'POST'
      });
      const deleted = payload.deleted || {};
      alert('기록을 초기화했습니다. 삭제된 방문 기록: ' + (deleted.visits || 0) + '건, 제외 요청 로그: ' + (deleted.excludedRequests || 0) + '건');
      refreshStats();
    }

    async function clearExcludedRequestLog() {
      if (!confirm("제외 요청 로그를 삭제할까요?")) return;
      const payload = await request('/api/excluded-requests', {
        method: 'DELETE'
      });
      const deleted = payload.deleted || {};
      alert('제외 요청 로그를 삭제했습니다: ' + (deleted.excludedRequests || 0) + '건');
      refreshStats();
    }

    function setupTabs() {
      const buttons = Array.from(document.querySelectorAll('[data-tab-target]'));
      if (!buttons.length) return;

      buttons.forEach(function(button) {
        button.addEventListener('click', function() {
          const group = button.getAttribute('data-tab-group') || 'default';
          const target = button.getAttribute('data-tab-target');
          const groupButtons = buttons.filter(function(item) {
            return (item.getAttribute('data-tab-group') || 'default') === group;
          });
          const groupPanels = Array.from(document.querySelectorAll('[data-tab-group-panel="' + group + '"]'));

          groupButtons.forEach(function(item) {
            const active = item === button;
            item.classList.toggle('active', active);
            item.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          groupPanels.forEach(function(panel) {
            panel.classList.toggle('active', panel.getAttribute('data-tab-panel') === target);
          });
        });
      });
    }

    const days = document.querySelectorAll(".chart button");
    function showDay(button) {
      days.forEach(day => day.setAttribute("aria-pressed", day === button));
      document.getElementById("day-summary").textContent = button.getAttribute("aria-label");
    }
    days.forEach(button => button.addEventListener("click", () => showDay(button)));
    showDay(days[days.length - 1]);
    setupTabs();
    setInterval(function() {
      if (!document.hidden && !document.querySelector(".field:focus, .field:not(:placeholder-shown)")) refreshStats();
    }, 60 * 60 * 1000);
  </script>
</body>
</html>`;
}
function writeVisit(visit) {
  insertInto("visits", visit);
  fs.appendFileSync(DATA_FILE, JSON.stringify(visit) + "\n", "utf8");
}

function writeExcludedRequest(entry) {
  insertInto("excluded_requests", entry);
  fs.appendFileSync(EXCLUDED_REQUESTS_FILE, JSON.stringify(entry) + "\n", "utf8");
}

function clearExcludedRequests() {
  const excludedRow = querySql("SELECT COUNT(*) AS count FROM excluded_requests;")[0] || {};
  const deleted = {
    excludedRequests: Number(excludedRow.count || 0)
  };

  runSql("DELETE FROM excluded_requests;");
  fs.writeFileSync(EXCLUDED_REQUESTS_FILE, "", "utf8");

  return { deleted };
}

function resetRecords() {
  const visitRow = querySql("SELECT COUNT(*) AS count FROM visits;")[0] || {};
  const excludedRow = querySql("SELECT COUNT(*) AS count FROM excluded_requests;")[0] || {};
  const deleted = {
    visits: Number(visitRow.count || 0),
    excludedRequests: Number(excludedRow.count || 0)
  };
  const resetAt = new Date().toISOString();

  runSql(`
    DELETE FROM visits;
    DELETE FROM excluded_requests;
  `);
  fs.writeFileSync(DATA_FILE, "", "utf8");
  fs.writeFileSync(EXCLUDED_REQUESTS_FILE, "", "utf8");
  saveAlertState({
    ...loadAlertState(),
    lastResetAt: resetAt,
    lastNoVisitAlertAt: "",
    lastRecoveredAt: ""
  });

  return { deleted, resetAt };
}

function makeVisit(req, payload) {
  const rawIp = getIp(req);
  const forwardedFor = getForwardedFor(req);
  const socketIp = getSocketIp(req);
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ip: normalizeIp(rawIp),
    rawIp,
    forwardedFor,
    socketIp,
    ...trackingFields(payload),
    title: payload.title || "Portfolio",
    referrer: payload.referrer || "",
    userAgent: req.headers["user-agent"] || "",
    visitorId: payload.visitorId || "",
    screen: payload.screen || "",
    language: payload.language || "",
    timezone: payload.timezone || "",
    testId: payload.testId || "",
    reason: payload.reason || "",
    clientVersion: payload.clientVersion || ""
  };
}

function getExclusionReason(visit) {
  const exclusions = loadExclusions();
  if (exclusions.excludedIps.includes(visit.ip)) {
    return { type: "ip", value: visit.ip };
  }
  if (exclusions.excludedVisitorIds.includes(visit.visitorId)) {
    return { type: "visitorId", value: visit.visitorId };
  }
  return null;
}

function readJsonBody(raw) {
  return raw ? JSON.parse(raw) : {};
}

function writeExclusions(type, operation, value) {
  if (!value) {
    throw new Error("Value is required");
  }

  const filePath = type === "ip" ? EXCLUDED_IPS_FILE : EXCLUDED_VISITOR_IDS_FILE;
  const currentValues = loadList(filePath);
  const nextValues = operation === "remove"
    ? currentValues.filter((item) => item !== value)
    : [...currentValues, value];

  return saveList(filePath, nextValues);
}

async function requestHandler(req, res) {
  const origin = req.headers.origin || "";
  const headers = corsHeaders(origin);
  const requestUrl = new URL(req.url || "/", "http://portfolio-tracker.local");
  const pathname = requestUrl.pathname;

  if (req.method === "OPTIONS") {
    if (!isAllowedOrigin(origin)) {
      json(res, 403, { ok: false, error: "Origin not allowed", version: TRACKER_VERSION }, headers);
      return;
    }
    res.writeHead(204, headers);
    res.end();
    return;
  }

  if (pathname === "/health") {
    const stats = getVisitStats();
    const alert = await maybeSendNoVisitAlert(stats);
    json(res, 200, {
      ok: true,
      timestamp: new Date().toISOString(),
      version: TRACKER_VERSION,
      storage: "sqlite",
      visits: stats.visits,
      lastVisitAt: stats.lastVisitAt,
      hoursSinceLastVisit: stats.hoursSinceLastVisit,
      lastResetAt: stats.lastResetAt,
      hoursSinceReset: stats.hoursSinceReset,
      stale: stats.stale,
      alertThresholdHours: NO_VISIT_ALERT_HOURS,
      alert
    }, headers);
    return;
  }

  if (pathname === "/track" && req.method === "GET") {
    json(res, 200, {
      ok: true,
      endpoint: "/track",
      accepts: "POST",
      message: "방문 추적 수신 대기 중입니다. 브라우저에서 직접 열면 이 상태 안내만 표시됩니다.",
      version: TRACKER_VERSION
    }, headers);
    return;
  }

  if (pathname === "/track" && req.method === "POST") {
    if (!isAllowedOrigin(origin)) {
      writeExcludedRequest({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        ip: normalizeIp(getIp(req)),
        rawIp: getIp(req),
        forwardedFor: getForwardedFor(req),
        socketIp: getSocketIp(req),
        path: requestUrl.pathname + requestUrl.search,
        title: "",
        referrer: "",
        userAgent: req.headers["user-agent"] || "",
        visitorId: "",
        screen: "",
        language: "",
        timezone: "",
        excludedBy: "origin",
        excludedValue: origin || "-"
      });
      json(res, 403, { ok: false, error: "Origin not allowed", version: TRACKER_VERSION }, headers);
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = readJsonBody(raw);
      const visit = makeVisit(req, payload);
      const exclusion = getExclusionReason(visit);
      if (exclusion) {
        writeExcludedRequest({
          ...visit,
          excludedBy: exclusion.type,
          excludedValue: exclusion.value
        });
        json(res, 200, { ok: true, excluded: true, reason: exclusion.type, id: visit.id, version: TRACKER_VERSION }, headers);
        return;
      }
      writeVisit(visit);
      queueEnrichment(visit.ip);
      json(res, 200, { ok: true, id: visit.id, version: TRACKER_VERSION }, headers);
    } catch (error) {
      json(res, 400, { ok: false, error: error.message, version: TRACKER_VERSION }, headers);
    }
    return;
  }

  if (pathname === "/api/exclusions/current-ip" && req.method === "POST") {
    if (!requireAuth(req, res)) return;
    const value = normalizeIp(getIp(req));
    const excludedIps = writeExclusions("ip", "add", value);
    json(res, 200, { ok: true, value, excludedIps });
    return;
  }

  if (pathname === "/api/exclusions/ip" && (req.method === "POST" || req.method === "DELETE")) {
    if (!requireAuth(req, res)) return;
    try {
      const payload = readJsonBody(await readBody(req));
      const excludedIps = writeExclusions("ip", req.method === "DELETE" ? "remove" : "add", String(payload.value || "").trim());
      json(res, 200, { ok: true, excludedIps });
    } catch (error) {
      json(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (pathname === "/api/exclusions/visitor" && (req.method === "POST" || req.method === "DELETE")) {
    if (!requireAuth(req, res)) return;
    try {
      const payload = readJsonBody(await readBody(req));
      const excludedVisitorIds = writeExclusions("visitor", req.method === "DELETE" ? "remove" : "add", String(payload.value || "").trim());
      json(res, 200, { ok: true, excludedVisitorIds });
    } catch (error) {
      json(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (pathname === "/api/records/reset" && req.method === "POST") {
    if (!requireAuth(req, res)) return;
    try {
      json(res, 200, { ok: true, ...resetRecords() });
    } catch (error) {
      json(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (pathname === "/api/excluded-requests" && req.method === "DELETE") {
    if (!requireAuth(req, res)) return;
    try {
      json(res, 200, { ok: true, ...clearExcludedRequests() });
    } catch (error) {
      json(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (pathname === "/api/stats") {
    if (!requireAuth(req, res)) return;
    json(res, 200, summarizeVisits());
    return;
  }

  if (pathname === "/" || pathname === "/dashboard") {
    if (!requireAuth(req, res)) return;
    html(res, 200, dashboardTemplate(summarizeVisits()));
    return;
  }

  text(res, 404, "Not Found", headers);
}

function startServers() {
  const cert = fs.readFileSync(SSL_CERT_PATH);
  const key = fs.readFileSync(SSL_KEY_PATH);

  https.createServer({ key, cert }, requestHandler).listen(HTTPS_PORT, () => {
    console.log(`HTTPS 방문 추적 서버 실행 중: ${HTTPS_PORT}`);
  });

  if (ENABLE_HTTP) {
    http.createServer(requestHandler).listen(HTTP_PORT, () => {
      console.log(`HTTP 방문 추적 서버 실행 중: ${HTTP_PORT}`);
    });
  }
}

if (require.main === module) {
  initializeDatabase();
  startServers();
}

module.exports = { initializeDatabase, requestHandler };

