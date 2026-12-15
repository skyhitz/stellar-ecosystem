// What the OpenTelemetry JS OTLP/HTTP exporters do when the endpoint redirects.
// Needs servers.mjs running.
const api = require("@opentelemetry/api");
const { TracerProvider, SimpleSpanProcessor, InMemorySpanExporter } = require("@opentelemetry/sdk-trace");
const { OTLPTraceExporter: JsonExporter } = require("@opentelemetry/exporter-trace-otlp-http");
const { OTLPTraceExporter: ProtoExporter } = require("@opentelemetry/exporter-trace-otlp-proto");
// The package's exports map hides package.json, so read it from disk.
const version = JSON.parse(
  require("node:fs").readFileSync(
    require("node:path").join(__dirname, "node_modules/@opentelemetry/exporter-trace-otlp-http/package.json"),
    "utf8",
  ),
).version;

const NEW = "http://127.0.0.1:8003";
const OLD = "http://localhost:8002";

(async () => {
  const mem = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: mem })] });
  const span = provider.getTracer("redirect-test").startSpan("GET /accounts/:id", { kind: api.SpanKind.SERVER });
  span.end();
  await provider.forceFlush().catch((errs) => console.log("forceFlush rejected:", JSON.stringify(errs).slice(0, 300)));
  await new Promise((r) => setTimeout(r, 300));
  const spans = mem.getFinishedSpans();
  console.log(`spans to export: ${spans.length}`);

  const targets = [
    ["straight to the new host (control)", `${NEW}/otlp/v1/traces`],
    ["old host answers 308", `${OLD}/otlp308/v1/traces`],
    ["old host answers 301", `${OLD}/otlp301/v1/traces`],
  ];
  console.log(`OpenTelemetry JS exporters ${version}`);
  for (const [kind, Exporter] of [["otlp-http (JSON)", JsonExporter], ["otlp-proto", ProtoExporter]]) {
    for (const [label, url] of targets) {
      await fetch(`${NEW}/__reset`);
      const exporter = new Exporter({
        url,
        headers: { "x-tenant-key": "ses_ingest_test", authorization: "Bearer metrics-key" },
        timeoutMillis: 5000,
      });
      const result = await new Promise((resolve) => exporter.export(spans, resolve));
      await exporter.shutdown();
      const seen = (await (await fetch(`${NEW}/__log`)).json()).map(
        (r) =>
          `${r.server.toUpperCase()} ${r.method} ${r.url} bytes=${r.bodyBytes} x-tenant-key=${r.tenantKey ? "yes" : "no"} authorization=${r.authorization ? "yes" : "no"}`,
      );
      console.log(`\n[${kind}] ${label}`);
      console.log(`  export result: ${result.code === 0 ? "SUCCESS" : "FAILED"}${result.error ? " - " + result.error.message : ""}`);
      console.log("  servers saw:\n    " + (seen.join("\n    ") || "(nothing)"));
    }
  }
})();
