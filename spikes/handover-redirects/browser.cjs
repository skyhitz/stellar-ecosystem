// Runs each redirect scenario in Chromium and prints what the browser did and
// what the new host actually received. Needs servers.mjs running.
const { chromium } = require("playwright");
const crypto = require("node:crypto");

const TENANT = "http://localhost:8001";
const OLD = "http://localhost:8002";
const NEW = "http://127.0.0.1:8003";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- in-page helpers (must be self-contained) ---
const doFetch = async ({ url, init, waitMs }) => {
  window.__violations = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    window.__violations.push({ blockedURI: e.blockedURI, directive: e.violatedDirective }),
  );
  let result;
  try {
    const r = await fetch(url, init);
    result = { ok: true, status: r.status, redirected: r.redirected, finalUrl: r.url };
  } catch (e) {
    result = { ok: false, error: String(e) };
  }
  await new Promise((r) => setTimeout(r, waitMs || 200));
  return { ...result, violations: window.__violations };
};

const doBeacon = async ({ url }) => {
  const queued = navigator.sendBeacon(url, "x");
  await new Promise((r) => setTimeout(r, 1000));
  return { queued };
};

const doScript = ({ src, integrity }) =>
  new Promise((resolve) => {
    window.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      window.__violations.push({ blockedURI: e.blockedURI, directive: e.violatedDirective }),
    );
    const s = document.createElement("script");
    s.src = src;
    s.integrity = integrity;
    s.crossOrigin = "anonymous";
    s.onload = () =>
      setTimeout(
        () => resolve({ loaded: true, trackerSrc: window.__trackerSrc, violations: window.__violations }),
        200,
      );
    s.onerror = () => setTimeout(() => resolve({ loaded: false, violations: window.__violations }), 200);
    document.head.appendChild(s);
  });

(async () => {
  const appJs = await (await fetch(`${NEW}/v/app.js`)).text();
  const integrity = "sha384-" + crypto.createHash("sha384").update(appJs).digest("base64");

  const browser = await chromium.launch();
  console.log("Chromium", browser.version());
  const page = await browser.newPage();

  const browserLog = [];
  page.on("console", (m) => browserLog.push(`[console.${m.type()}] ${m.text()}`));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Log.enable");
  cdp.on("Log.entryAdded", ({ entry }) => browserLog.push(`[${entry.source}.${entry.level}] ${entry.text}`));

  const trackerInit = {
    method: "POST",
    keepalive: true,
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: '{"type":"event","payload":{"website":"x","url":"/"}}',
  };
  const simpleInit = { method: "POST", credentials: "omit", headers: { "Content-Type": "text/plain" }, body: "x" };

  const cases = [
    ["A. Tracker-style JSON POST, straight to the new host (control)", "none", doFetch, { url: `${NEW}/e`, init: trackerInit }],
    ["B. Tracker-style JSON POST to the old host, which answers 308", "none", doFetch, { url: `${OLD}/e`, init: trackerInit }],
    ["C. Simple text/plain POST to the old host, 308 carries ACAO", "none", doFetch, { url: `${OLD}/e`, init: simpleInit }],
    ["D. Simple text/plain POST to the old host, 308 without ACAO", "none", doFetch, { url: `${OLD}/e-noacao`, init: simpleInit }],
    ["E. sendBeacon to the old host, 308", "none", doBeacon, { url: `${OLD}/e` }],
    ["F. Tenant CSP connect-src names only the old host; simple POST, 308", "connectOldOnly", doFetch, { url: `${OLD}/e`, init: simpleInit }],
    ["G. SRI script tag straight from the new host (control)", "none", doScript, { src: `${NEW}/v/app.js`, integrity }],
    ["H. SRI script tag via the old host, 301 carries ACAO", "none", doScript, { src: `${OLD}/v/app.js`, integrity }],
    ["I. SRI script tag via the old host, 301 without ACAO", "none", doScript, { src: `${OLD}/v/app-noacao.js`, integrity }],
    ["J. Tenant CSP script-src names only the old host; SRI script, 301", "scriptOldOnly", doScript, { src: `${OLD}/v/app.js`, integrity }],
  ];

  for (const [name, csp, fn, args] of cases) {
    await fetch(`${NEW}/__reset`);
    await page.goto(`${TENANT}/?csp=${csp}`);
    browserLog.length = 0;
    const result = await page.evaluate(fn, args);
    await sleep(300);
    const seen = (await (await fetch(`${NEW}/__log`)).json()).map(
      (r) => `${r.server.toUpperCase()} ${r.method} ${r.url}  Origin=${r.origin}  bytes=${r.bodyBytes}`,
    );
    console.log(`\n=== ${name}`);
    console.log("  page result:", JSON.stringify(result));
    console.log("  servers saw:", seen.length ? "\n    " + seen.join("\n    ") : "(nothing)");
    const errs = browserLog.filter((l) => !l.includes("favicon"));
    if (errs.length) console.log("  browser said:\n    " + errs.join("\n    "));
  }

  await browser.close();
})();
