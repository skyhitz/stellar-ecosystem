#!/usr/bin/env bash
# Starts the three local servers, runs every case, then stops the servers.
# Setup steps are in README.md.
set -euo pipefail
cd "$(dirname "$0")"

node servers.mjs &
SERVERS=$!
trap 'kill "$SERVERS"' EXIT
for _ in $(seq 50); do
  curl -sf http://127.0.0.1:8003/__reset >/dev/null && break
  sleep 0.1
done

PYTHON=python3
if [ -x .venv/bin/python ]; then PYTHON=.venv/bin/python; fi

echo "## Browser"
node browser.cjs
echo
echo "## Server-side client with browser headers"
node forge-headers.mjs
echo
echo "## OpenTelemetry JS exporters"
node otlp-node.cjs
echo
echo "## OpenTelemetry Python exporter"
"$PYTHON" otlp_python.py
echo
echo "## OpenTelemetry Collector"
if [ -x build/otelcol/otelcol-redirect-test ]; then
  "$PYTHON" collector.py
else
  echo "Skipped: build the Collector first with ./build-collector.sh"
fi
