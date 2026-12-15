"""What the OpenTelemetry Python OTLP/HTTP exporter does when the endpoint redirects.

Needs servers.mjs running.
"""
import json
import logging
import urllib.request
from importlib.metadata import version

from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind

logging.basicConfig(level=logging.ERROR, format="  exporter log: %(message)s")

NEW = "http://127.0.0.1:8003"
OLD = "http://localhost:8002"

mem = InMemorySpanExporter()
provider = TracerProvider()
provider.add_span_processor(SimpleSpanProcessor(mem))
with provider.get_tracer("redirect-test").start_as_current_span("GET /accounts/{id}", kind=SpanKind.SERVER):
    pass
spans = mem.get_finished_spans()

print(f"opentelemetry-exporter-otlp-proto-http {version('opentelemetry-exporter-otlp-proto-http')}")
for label, url in [
    ("straight to the new host (control)", f"{NEW}/otlp/v1/traces"),
    ("old host answers 308", f"{OLD}/otlp308/v1/traces"),
    ("old host answers 301", f"{OLD}/otlp301/v1/traces"),
]:
    urllib.request.urlopen(f"{NEW}/__reset")
    print(f"\n[python otlp-proto-http] {label}")
    exporter = OTLPSpanExporter(
        endpoint=url,
        headers={"x-tenant-key": "ses_ingest_test", "authorization": "Bearer metrics-key"},
        timeout=5,
    )
    result = exporter.export(spans)
    exporter.shutdown()
    seen = json.load(urllib.request.urlopen(f"{NEW}/__log"))
    print(f"  export result: {result.name}")
    print("  servers saw:")
    for r in seen:
        print(
            f"    {r['server'].upper()} {r['method']} {r['url']} bytes={r['bodyBytes']} "
            f"x-tenant-key={'yes' if r['tenantKey'] else 'no'} authorization={'yes' if r['authorization'] else 'no'}"
        )
    if not seen:
        print("    (nothing)")
