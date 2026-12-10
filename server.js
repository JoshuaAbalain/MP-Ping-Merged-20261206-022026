const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const ENV_PATH = path.join(ROOT, ".env");
const WEB_ROOT = path.join(ROOT, "www");

function loadEnvFile() {
  if (!fs.existsSync(ENV_PATH)) return;
  for (const line of fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const split = trimmed.indexOf("=");
    if (split < 1) continue;
    const key = trimmed.slice(0, split).trim();
    let value = trimmed.slice(split + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvFile();

const PORT = Number(process.env.PORT || 5502);
const API_KEY = process.env.GEMINI_API_KEY || "";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const requests = new Map();
const insightCache = new Map();
let dailyUsage = {date: new Date().toISOString().slice(0, 10), count: 0};
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8"
};

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

function allowRequest(ip) {
  const now = Date.now();
  const entry = requests.get(ip) || {start: now, count: 0};
  if (now - entry.start > 60_000) { entry.start = now; entry.count = 0; }
  entry.count++;
  requests.set(ip, entry);
  return entry.count <= 5;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  const hosts = [req.headers.host, req.headers["x-forwarded-host"]]
    .filter(Boolean).map(host => String(host).toLowerCase());
  if (!origin || !hosts.length) return false;
  try { return hosts.includes(new URL(origin).host.toLowerCase()); }
  catch { return false; }
}

function allowDailyRequest() {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyUsage.date !== today) dailyUsage = {date: today, count: 0};
  if (dailyUsage.count >= 30) return false;
  dailyUsage.count++;
  return true;
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw new Error("Request is too large.");
  }
  try { return JSON.parse(raw || "{}"); }
  catch { throw new Error("Request body must be valid JSON."); }
}

function cleanMetrics(input) {
  const numberFields = [
    "activeClients", "dueToday", "paidThisMonth", "expectedThisMonth",
    "collectedThisMonth", "outstandingThisMonth", "overdueBills",
    "overdueClients", "overdueAmount", "onTimePayments", "latePayments"
  ];
  const out = {};
  for (const field of numberFields) {
    const value = Number(input && input[field]);
    if (!Number.isFinite(value) || value < 0) throw new Error("Payment summary contains invalid numbers.");
    out[field] = Math.round(value * 100) / 100;
  }
  if (!Array.isArray(input.monthlyCollections) || input.monthlyCollections.length > 6) {
    throw new Error("Payment summary has an invalid monthly trend.");
  }
  out.monthlyCollections = input.monthlyCollections.map(item => ({
    month: String(item.month || "").slice(0, 20),
    collected: Math.max(0, Math.round(Number(item.collected) || 0))
  }));
  return out;
}

async function generateInsights(metrics) {
  const request = () => fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(MODEL) + ":generateContent", {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: {
      "x-goog-api-key": API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      systemInstruction: {parts: [{text: [
        "You are MP-Ping’s collection insights assistant. Use the payment totals provided and return exactly three short lines:",
        "Collected: [amount collected this month]",
        "Unpaid: [amount still unpaid this month]",
        "Suggested next step: [one direct action for the owner]",
        "",
        "Use \u20B1 for amounts. Call a bill overdue only when it is past its due date.",
        "Give one formal, direct action under 12 words. Refer to customers as the client or clients.",
        "When a payment reminder is appropriate, write: Send a payment reminder to the client.",
        "If the totals support a specific group, name that group without names, such as: Send payment reminders to clients with overdue bills.",
        "When no bills are unpaid, suggest reviewing payment records or the next billing cycle."
      ].join("\n")}]},
      contents: [{parts: [{text: "Analyze this aggregate payment summary and suggest practical follow-up actions:\n" + JSON.stringify(metrics)}]}],
      generationConfig: {maxOutputTokens: 420, temperature: 0.3}
    })
  });
  let response = await request();
  if ([502, 503, 504].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 900));
    response = await request();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error && body.error.message;
    if (response.status === 429) throw new Error("Gemini's free-tier quota or rate limit was reached. Wait and try again later; no paid upgrade is configured by this app.");
    throw new Error(message || "Gemini API returned an error (HTTP " + response.status + "). Check free-tier access and the model name.");
  }
  const text = (body.candidates || []).flatMap(candidate => candidate.content && candidate.content.parts || [])
    .map(part => part.text || "").join("\n");
  if (!text.trim()) throw new Error("The AI provider returned an empty response.");
  return text.trim().slice(0, 3000);
}

async function handleInsights(req, res) {
  if (!API_KEY) {
    return send(res, 503, {error: "Gemini is not configured. Add GEMINI_API_KEY to .env and restart the app."});
  }
  if (!sameOrigin(req)) {
    return send(res, 403, {error: "This request must come from the M.P. PING app."});
  }
  if (!allowRequest(req.socket.remoteAddress || "unknown")) {
    return send(res, 429, {error: "Too many requests. Wait a minute before generating more insights."});
  }
  try {
    const body = await readJson(req);
    const metrics = cleanMetrics(body.metrics);
    const cacheKey = crypto.createHash("sha256").update(JSON.stringify(metrics)).digest("hex");
    const cached = insightCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return send(res, 200, {insights: cached.insights});
    if (!allowDailyRequest()) return send(res, 429, {error: "The app has reached its daily free-tier safeguard. Try again tomorrow."});
    const insights = await generateInsights(metrics);
    insightCache.set(cacheKey, {insights, expiresAt: Date.now() + 6 * 60 * 60 * 1000});
    send(res, 200, {insights: insights});
  } catch (error) {
    const status = error.message === "Request is too large." ? 413 : 400;
    send(res, status, {error: error.message || "Could not generate insights."});
  }
}

function serveFile(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); }
  catch { res.writeHead(400); return res.end("Bad request"); }
  const relative = pathname.replace(/^\/+/, "") || "index.html";
  if (relative.split(/[\\/]/).some(part => part.startsWith(".")) ||
      ["server.js", "package.json", "README.md"].includes(relative)) {
    res.writeHead(404); return res.end("Not found");
  }
  const file = path.resolve(WEB_ROOT, relative);
  if (file !== WEB_ROOT && !file.startsWith(WEB_ROOT + path.sep)) {
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.stat(file, (statError, stat) => {
    if (statError || !stat.isFile()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/insights") return handleInsights(req, res);
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, {"Allow": "GET, HEAD, POST"}); return res.end("Method not allowed");
  }
  serveFile(req, res);
});

server.listen(PORT, process.env.HOST || "0.0.0.0", () => {
  console.log("M.P. PING is running at http://localhost:" + PORT);
  if (!API_KEY) console.log("AI insights are disabled until GEMINI_API_KEY is set in .env.");
});

