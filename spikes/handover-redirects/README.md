# Spike: handover redirects

What happens to each kind of traffic when the service moves to a new domain and
the old one answers with a redirect. The RFP accepts "either transfer of domain
ownership or a permanent redirect from the old domain" at handover. These tests
are why the design uses a dedicated, transferable domain from the first real
tracker tag instead ([`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md),
section 8).

In short:

- The tracker's event posts don't survive a redirect. They need a CORS
  preflight, and browsers don't follow redirects on preflights.
- Requests that do get through a redirect arrive with `Origin: null`, so the
  edge can't tell which site sent them.
- A tracker script loaded through a redirect still sees its own URL as the old
  one, and by default that's where it sends its events.
- A project's Content Security Policy that names the old host blocks the new
  one.
- Of the OTLP clients, only the Collector follows a redirect, and only a 308.
  The JavaScript exporters fail, and the Python exporter reports success while
  delivering nothing.

## Setup

Three local servers stand in for the real hosts:

| Server | Address | Stands for |
| --- | --- | --- |
| Tenant | `http://localhost:8001` | A project's website. `?csp=` picks its Content Security Policy. |
| Old | `http://localhost:8002` | The old service domain after a handover. It redirects everything to the new one: event posts with 308, the tracker script with 301, and OTLP paths with the status in the path (`/otlp301/...`, `/otlp308/...`). |
| New | `http://127.0.0.1:8003` | The new service domain, with working endpoints. |

The old and new servers log every request they receive, so each case shows
what actually reached the new host, not only what the client reported.

## Results

Run on December 15, 2026, with Chromium 158.0.8127.88 through Playwright
1.63.0, the OpenTelemetry JavaScript exporters 0.302.0 on Node.js 22,
`opentelemetry-exporter-otlp-proto-http` 1.46.1 on Python 3.13, and a Collector
built from `otlphttpexporter` v0.167.0. The full output is in
[`results.txt`](results.txt).

### Browser

| Case | Result |
| --- | --- |
| A. Tracker-style JSON post straight to the new host (control) | Delivered |
| B. Tracker-style JSON post to the old host, which answers 308 | Blocked: "Redirect is not allowed for a preflight request". Nothing reached the new host. |
| C. Plain-text post to the old host, 308 with `Access-Control-Allow-Origin` | Delivered, with `Origin: null` |
| D. The same, without `Access-Control-Allow-Origin` on the redirect | Blocked by CORS |
| E. `sendBeacon` to the old host, 308 | Delivered, with `Origin: null` |
| F. Tenant CSP whose `connect-src` names only the old host | Blocked: the redirect target violates `connect-src` |
| G. Script tag with an integrity hash, straight from the new host (control) | Loaded |
| H. The same script through the old host, 301 with `Access-Control-Allow-Origin` | Loaded, but `document.currentScript.src` is the old URL |
| I. The same, without `Access-Control-Allow-Origin` on the redirect | Not loaded |
| J. Tenant CSP whose `script-src` names only the old host | Blocked: the redirect target violates `script-src` |

Umami's tracker posts JSON with `Content-Type: application/json`, which always
needs a preflight, so case B is what happens to every event. Unless the tag sets
`data-host-url` or the build fixes a host, Umami's tracker takes its endpoint
from `document.currentScript.src`, so a tracker loaded as in case H still sends
its events to the old host.

### Server-side client

`forge-headers.mjs` posts from Node.js with a forged `Origin`,
`Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: cors`, `Sec-Fetch-Dest: empty`
and three browser user agents. The server receives every header exactly as
sent. This is why the design doesn't treat these headers as proof of a browser
([`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md), section 3.5).

### OTLP exporters

| Client | Old host answers 308 | Old host answers 301 |
| --- | --- | --- |
| OpenTelemetry JS, `exporter-trace-otlp-http` and `exporter-trace-otlp-proto` 0.302.0 | Export fails ("Permanent Redirect"). Nothing delivered. | Export fails ("Moved Permanently"). Nothing delivered. |
| OpenTelemetry Python, `exporter-otlp-proto-http` 1.46.1 | Export reports success. Nothing delivered. | Export reports success. Nothing delivered. |
| Collector, `otlphttp` exporter v0.167.0 | Followed. Spans and headers delivered. | Re-sent as a GET without the spans (its body is an empty gzip stream), which gets 405. The Collector logs "Exporting failed. Dropping data." |

The Python exporter's transport turns redirects off
(`allow_redirects=False` in `opentelemetry/exporter/http/transport/_requests.py`,
`Retry(0, redirect=False)` in `_urllib3.py`, both in
`opentelemetry-exporter-http-transport` 0.67b1), and the exporter counts any
status from 200 to 399 as success (`opentelemetry/exporter/otlp/common/http.py`,
line 211, in `opentelemetry-exporter-otlp-common` 0.67b1). So a redirect looks
like a successful export.

The Collector sent its configured `x-tenant-key` and `Authorization` headers to
the redirect target too, although it was a different host. It also logs that
the `otlphttp` name is deprecated in favor of `otlp_http`, which exists from
v0.144. The Setup snippet keeps `otlphttp`, which every version accepts.

## Run it

Needs Node.js 22 or later, Python 3.10 or later, and, for the Collector case,
Go 1.24 or later. Everything runs on localhost, on ports 8001 to 8003 and 4318.

```sh
cd spikes/handover-redirects
npm install
npx playwright install chromium   # only if Playwright has no Chromium yet
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./build-collector.sh              # optional: builds the Collector into build/
./run.sh
```

`run.sh` starts the servers, runs every case and stops the servers. Without a
built Collector, it skips that case. This folder isn't part of the pnpm
workspace, so it has its own `package.json`.

## Files

| File | What it does |
| --- | --- |
| `servers.mjs` | The tenant, old and new servers |
| `browser.cjs` | Browser cases A to J, in headless Chromium |
| `forge-headers.mjs` | Server-side posts with forged browser headers |
| `otlp-node.cjs` | OpenTelemetry JS exporters against the old host |
| `otlp_python.py` | OpenTelemetry Python exporter against the old host |
| `collector.py` | Starts the Collector with `collector/config.yaml` and sends it a span |
| `collector/builder.yaml` | Manifest for a minimal Collector: the OTLP receiver and the OTLP/HTTP exporter |
| `collector/config.yaml` | A project's Collector, exporting to the old host |
| `build-collector.sh` | Builds that Collector with the OpenTelemetry Collector Builder v0.167.0 |
| `run.sh` | Runs everything |
| `results.txt` | Output of the run behind the tables above |
