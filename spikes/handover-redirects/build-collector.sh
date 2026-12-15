#!/usr/bin/env bash
# Builds the minimal Collector in collector/builder.yaml into build/otelcol/.
# Needs Go 1.24 or later. Modules come from the Go module proxy.
set -euo pipefail
cd "$(dirname "$0")"
GOBIN="$PWD/build/bin" go install go.opentelemetry.io/collector/cmd/builder@v0.167.0
./build/bin/builder --config collector/builder.yaml
