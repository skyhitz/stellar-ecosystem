// A server-side client (Node's built-in fetch) sending the headers a header-based
// browser check looks for, with a different user agent each time. The server logs
// them exactly as sent: none of them proves that a browser made the request.
// Needs servers.mjs running.
const NEW = "http://127.0.0.1:8003";
const UAS = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
];

await fetch(`${NEW}/__reset`);
for (const ua of UAS) {
  await fetch(`${NEW}/e`, {
    method: "POST",
    headers: {
      Origin: "https://registered-tenant.example",
      "Sec-Fetch-Site": "cross-site",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      "User-Agent": ua,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "event", payload: { website: "site-id", url: "/" } }),
  });
}
for (const r of await (await fetch(`${NEW}/__log`)).json()) {
  console.log(
    `${r.method} ${r.url} Origin=${r.origin} Sec-Fetch-Site=${r.secFetchSite} Sec-Fetch-Mode=${r.secFetchMode} Sec-Fetch-Dest=${r.secFetchDest}\n  UA=${r.userAgent}`,
  );
}
