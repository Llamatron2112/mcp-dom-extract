// Smoke test: starts a local HTTP server with a fixture page, drives the built
// MCP server over stdio, and prints every JSON-RPC response.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";

const HTML = `<!doctype html>
<html lang="en">
  <head><title>Demo page</title></head>
  <body>
    <article class="product">
      <h1 class="name">Fancy Widget</h1>
      <p class="price">$19.99</p>
      <a class="buy-link" href="/buy?id=42">Buy</a>
      <ul class="features"><li>Reliable</li><li>Fast</li><li>Economical</li></ul>
    </article>
  </body>
</html>`;

// The page cache should collapse the 5+ fetches of the same URL into 1:
// 1 request for /robots.txt + 1 for the page itself.
let requestCount = 0;

const httpServer = http.createServer((req, res) => {
  requestCount += 1;
  if (req.url === "/robots.txt") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("User-Agent: *\nDisallow: /private/\nAllow: /\n");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(HTML);
});
await new Promise((resolve) => httpServer.listen(18765, "127.0.0.1", resolve));

const child = spawn("node", ["dist/index.js"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const responses = [];
let buffer = "";
child.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  let newlineIndex;
  while ((newlineIndex = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (line) responses.push(JSON.parse(line));
  }
});

const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

const URL = "http://127.0.0.1:18765/";

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0.0.1" },
  },
});
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
send({
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: {
    name: "extract_data_from_url",
    arguments: {
      url: URL,
      selectors: [
        { name: "product_name", css: ".product .name" },
        { name: "price", css: ".price" },
        { name: "buy_link", css: ".buy-link", attribute: "href" },
        { name: "features", css: ".features li", multiple: true },
      ],
    },
  },
});
send({
  jsonrpc: "2.0",
  id: 4,
  method: "tools/call",
  params: {
    name: "extract_page_text",
    arguments: { url: URL, max_length: 120 },
  },
});
send({
  jsonrpc: "2.0",
  id: 5,
  method: "tools/call",
  params: {
    name: "inspect_page_structure",
    arguments: { url: URL, max_nodes: 100 },
  },
});
send({
  jsonrpc: "2.0",
  id: 6,
  method: "tools/call",
  params: {
    name: "discover_selectors",
    arguments: {
      url: URL,
      targets: [
        { name: "price", keywords: ["19.99"] },
        { name: "buy_link", keywords: ["Buy"] },
      ],
    },
  },
});
send({
  jsonrpc: "2.0",
  id: 7,
  method: "tools/call",
  params: {
    name: "probe_selectors",
    arguments: {
      url: URL,
      selectors: [
        { name: "price", css: ".price" },
        { name: "missing", css: ".does-not-exist" },
      ],
    },
  },
});
// Disallowed by the fixture robots.txt (Disallow: /private/) → must error.
send({
  jsonrpc: "2.0",
  id: 8,
  method: "tools/call",
  params: {
    name: "extract_data_from_url",
    arguments: {
      url: `${URL}private/`,
      selectors: [{ name: "x", css: "body" }],
    },
  },
});
// Custom max_value_length: "Fancy Widget" must be truncated to "Fancy…".
send({
  jsonrpc: "2.0",
  id: 9,
  method: "tools/call",
  params: {
    name: "extract_data_from_url",
    arguments: {
      url: URL,
      max_value_length: 5,
      selectors: [{ name: "short_name", css: ".product .name" }],
    },
  },
});

await new Promise((resolve) => setTimeout(resolve, 4000));
child.kill();
httpServer.close();
console.log(JSON.stringify(responses, null, 2));
console.log(`Fixture server requests: ${requestCount}`);
assert.equal(
  requestCount,
  2,
  `expected exactly 2 requests (1 robots.txt + 1 page) thanks to the caches, but the fixture server served ${requestCount}`,
);
