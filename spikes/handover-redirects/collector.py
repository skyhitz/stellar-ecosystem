"""Runs a real Collector (otlphttp exporter v0.167.0) against redirecting endpoints.

Needs servers.mjs running and the Collector built with build-collector.sh.
Usage: collector.py [COLLECTOR_BINARY] [CONFIG]
"""
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind

HERE = Path(__file__).resolve().parent
COLLECTOR = sys.argv[1] if len(sys.argv) > 1 else str(HERE / "build" / "otelcol" / "otelcol-redirect-test")
CONFIG = sys.argv[2] if len(sys.argv) > 2 else str(HERE / "collector" / "config.yaml")
NEW = "http://127.0.0.1:8003"

urllib.request.urlopen(f"{NEW}/__reset")
proc = subprocess.Popen([COLLECTOR, "--config", CONFIG], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
try:
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", 4318), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)

    mem = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(mem))
    with provider.get_tracer("redirect-test").start_as_current_span("GET /accounts/{id}", kind=SpanKind.SERVER):
        pass
    print("app -> its own collector:", OTLPSpanExporter(endpoint="http://127.0.0.1:4318/v1/traces", timeout=5).export(mem.get_finished_spans()).name)

    time.sleep(4)
    print("servers saw:")
    for r in json.load(urllib.request.urlopen(f"{NEW}/__log")):
        print(
            f"  {r['server'].upper()} {r['method']} {r['url']} bytes={r['bodyBytes']} "
            f"x-tenant-key={'yes' if r['tenantKey'] else 'no'} authorization={'yes' if r['authorization'] else 'no'}"
        )
finally:
    proc.terminate()
    out, _ = proc.communicate(timeout=10)

print("collector log (warnings and errors):")
for line in out.splitlines():
    if "error" in line.lower() or "warn" in line.lower() or "dropping" in line.lower():
        print("  " + line[:1400])
