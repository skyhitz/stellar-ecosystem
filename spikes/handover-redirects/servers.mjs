// Three local origins that stand in for the real hosts:
//   TENANT  http://localhost:8001   a project's website, with an optional CSP
//   OLD     http://localhost:8002   the old service domain after a handover: redirects everything
//   NEW     http://127.0.0.1:8003   the new service domain: working endpoints
// Every request to OLD and NEW is logged; GET NEW/__log returns the log, GET NEW/__reset clears it.
import http from "node:http";

const TENANT = 8001;
const OLD = 8002;
const NEW = 8003;
const NEW_ORIGIN = `http://127.0.0.1:${NEW}`;

export const APP_JS =
  "window.__trackerLoads = (window.__trackerLoads || 0) + 1;" +
  "window.__trackerSrc = document.currentScript ? document.currentScript.src : null;";

const log = [];

function record(server, req, bodyBytes) {
  const h = req.headers;
  log.push({
    server,
    method: req.method,
    url: req.url,
    bodyBytes,
    origin: h["origin"] ?? null,
    secFetchSite: h["sec-fetch-site"] ?? null,
    secFetchMode: h["sec-fetch-mode"] ?? null,
    secFetchDest: h["sec-fetch-dest"] ?? null,
    contentType: h["content-type"] ?? null,
    userAgent: h["user-agent"] ?? null,
    tenantKey: h["x-tenant-key"] ?? null,
    authorization: h["authorization"] ?? null,
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let n = 0;
    req.on("data", (c) => (n += c.length));
    req.on("end", () => resolve(n));
  });
}

// OLD: a blanket redirect, as a "permanent redirect from the old domain" would be.
http
  .createServer(async (req, res) => {
    const bodyBytes = await readBody(req);
    record("old", req, bodyBytes);
    const path = new URL(req.url, "http://x").pathname;
    const withAcao = !path.includes("noacao");
    const redirect = (status, to) => {
      const headers = { Location: NEW_ORIGIN + to };
      if (withAcao) headers["Access-Control-Allow-Origin"] = "*";
      res.writeHead(status, headers);
      res.end();
    };
    if (path === "/e" || path === "/e-noacao") return redirect(308, "/e");
    if (path === "/v/app.js" || path === "/v/app-noacao.js") return redirect(301, "/v/app.js");
    const m = path.match(/^\/otlp(301|302|307|308)\/v1\/traces$/);
    if (m) return redirect(Number(m[1]), `/otlp/v1/traces?via=${m[1]}`);
    res.writeHead(404);
    res.end();
  })
  .listen(OLD, "localhost");

// NEW: the endpoints as they should behave.
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__log") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(log));
    }
    if (url.pathname === "/__reset") {
      log.length = 0;
      res.writeHead(204);
      return res.end();
    }
    const bodyBytes = await readBody(req);
    record("new", req, bodyBytes);
    const cors = { "Access-Control-Allow-Origin": "*" };
    if (url.pathname === "/e") {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...cors,
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "content-type",
          "Access-Control-Max-Age": "0",
        });
        return res.end();
      }
      res.writeHead(req.method === "POST" ? 202 : 405, cors);
      return res.end();
    }
    if (url.pathname === "/v/app.js") {
      res.writeHead(200, { ...cors, "content-type": "text/javascript", "cache-control": "no-store" });
      return res.end(APP_JS);
    }
    if (url.pathname === "/otlp/v1/traces") {
      if (req.method !== "POST") {
        res.writeHead(405);
        return res.end();
      }
      const json = (req.headers["content-type"] || "").includes("json");
      res.writeHead(200, { "content-type": json ? "application/json" : "application/x-protobuf" });
      return res.end(json ? "{}" : "");
    }
    res.writeHead(404);
    res.end();
  })
  .listen(NEW, "127.0.0.1");

// TENANT: a project's page, with the CSP named in ?csp=
const CSP = {
  none: null,
  connectOldOnly: "connect-src 'self' http://localhost:8002",
  scriptOldOnly: "script-src 'self' 'unsafe-inline' http://localhost:8002",
};
http
  .createServer((req, res) => {
    const csp = CSP[new URL(req.url, "http://x").searchParams.get("csp") || "none"];
    const headers = { "content-type": "text/html" };
    if (csp) headers["Content-Security-Policy"] = csp;
    res.writeHead(200, headers);
    res.end("<!doctype html><title>tenant</title><body>tenant site</body>");
  })
  .listen(TENANT, "localhost");

console.log("servers up: tenant :8001, old :8002, new :8003");
