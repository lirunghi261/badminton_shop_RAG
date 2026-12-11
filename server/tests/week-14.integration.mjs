import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

Object.assign(process.env, {
  NODE_ENV: "test",
  CLIENT_URL: "https://demo.example.test",
  MONGODB_URI: "mongodb://127.0.0.1:27017/unused_in_week_14",
  JWT_ACCESS_SECRET: randomUUID(),
  JWT_REFRESH_SECRET: randomUUID(),
});

const { createApp } = await import("../dist/app.js");
const { sanitizeRichText } = await import("../dist/utils/sanitizeRichText.js");

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return "http://127.0.0.1:" + server.address().port;
}

test("liveness stays available when MongoDB is disconnected and readiness is not cached", async (t) => {
  const baseUrl = await listen(t, createApp());
  const health = await fetch(baseUrl + "/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).data.status, "ok");

  const ready = await fetch(baseUrl + "/api/ready");
  assert.equal(ready.status, 503);
  assert.equal(ready.headers.get("cache-control"), "no-store");
  assert.deepEqual(await ready.json(), {
    success: false,
    data: { service: "badminton-shop-api", status: "unavailable" },
  });
});

test("HTTP and chat logs share a server-generated ID without request contents", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const baseUrl = await listen(t, createApp({
    logRequests: true,
    ragChat: async () => ({ answer: "Sample answer", citedProducts: [], needsClarification: false, missingFields: [] }),
  }));

  const response = await fetch(baseUrl + "/api/rag/chat?marker=query-marker", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: process.env.CLIENT_URL,
      Cookie: "example=cookie-marker",
      "X-Request-Id": "client-id-marker",
    },
    body: JSON.stringify({ message: "body-marker" }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("access-control-expose-headers"), /X-Request-Id/);
  const requestId = response.headers.get("x-request-id");
  assert.match(requestId, /^[0-9a-f-]{36}$/i);
  assert.equal((await response.json()).data.requestId, requestId);

  const lines = info.mock.calls.map(({ arguments: [line] }) => line);
  const events = lines.map((line) => JSON.parse(line));
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((event) => event.event).sort(), ["http.request", "rag.chat"]);
  for (const event of events) {
    assert.equal(event.requestId, requestId);
    assert.equal(event.status, 200);
    assert.ok(Number.isInteger(event.durationMs) && event.durationMs >= 0);
  }
  assert.equal(events.find((event) => event.event === "http.request").route, "/api/rag/chat");
  assert.doesNotMatch(lines.join("\n"), /query-marker|body-marker|cookie-marker|client-id-marker/);
});

test("product descriptions preserve the allowed HTML and drop unsupported styles and attributes", () => {
  const richText = '<section><h2>Racket</h2><p style="text-align:center;color:red" data-test="discard">Lightweight <strong>frame</strong></p></section>';
  assert.equal(sanitizeRichText(richText), '<h2>Racket</h2><p style="text-align:center">Lightweight <strong>frame</strong></p>');
});
