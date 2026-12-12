import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

Object.assign(process.env, {
  NODE_ENV: "test",
  CLIENT_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/unused_in_week_12",
  JWT_ACCESS_SECRET: "week12-test-access-placeholder-secret",
  JWT_REFRESH_SECRET: "week12-test-refresh-placeholder-secret",
  RAG_LLM_API_KEY: "week12-test-provider-placeholder-secret",
  RAG_CHAT_RATE_LIMIT: "10",
  RAG_CHAT_TIMEOUT_MS: "200",
});

const { app, createApp } = await import("../dist/app.js");
const { env } = await import("../dist/config/env.js");
const { RagChatUnavailableError } = await import("../dist/modules/rag/rag-chat.js");

const reply = {
  answer: "Bạn muốn tìm sản phẩm nào?",
  citedProducts: [],
  needsClarification: true,
  missingFields: ["category"],
};
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

async function listen(t, application) {
  const server = application.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    health: () => fetch(`${baseUrl}/api/health`),
    post: (body, { headers, path = "chat", ...options } = {}) => fetch(`${baseUrl}/api/rag/${path}`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "Content-Type": "application/json", Origin: env.CLIENT_URL, ...headers },
      ...options,
    }),
  };
}

test("accepts feedback for successful replies, validates rating and logs no chat contents or token", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const { post } = await listen(t, createApp({ ragChat: async () => reply }));
  const chat = await post({ message: "private question" });
  const { data: { requestId, feedbackToken: token } } = await chat.json();
  const vote = { requestId, token, rating: "not_helpful" };
  const options = { path: "feedback" };
  assert.equal((await post({ ...vote, token: "0".repeat(64) }, options)).status, 403);
  assert.equal((await post({ ...vote, rating: "maybe" }, options)).status, 400);
  assert.equal((await post({ ...vote, comment: "private comment" }, options)).status, 400);
  assert.equal((await post("{", options)).status, 400);
  assert.equal((await post({ ...vote, comment: "x".repeat(1100) }, options)).status, 413);
  assert.equal((await post(vote, options)).status, 204);
  const records = info.mock.calls.map(({ arguments: [line] }) => JSON.parse(line))
    .filter(({ event }) => event === "rag.feedback");
  assert.deepEqual(records, [{ event: "rag.feedback", requestId, rating: "not_helpful" }]);
});

async function expectChatError(response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.equal(body.success, false);
  assert.equal(body.error.code, code);
  assert.match(body.error.requestId, uuid);
  assert.equal(response.headers.get("x-request-id"), body.error.requestId);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return body;
}

test("default app returns 503 for chat without a service and still serves health", async (t) => {
  const { post, health } = await listen(t, app);
  await expectChatError(await post({ message: "Chọn vợt cho người mới" }), 503, "RAG_UNAVAILABLE");
  const response = await health();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.status, "ok");
  assert.equal(response.headers.get("x-request-id"), null);
});

test("accepts valid chat history and shares the server-generated request ID through CORS and logs", async (t) => {
  const logs = t.mock.method(console, "info", () => {});
  const service = t.mock.fn(async () => reply);
  const { post } = await listen(t, createApp({ ragChat: service }));
  const response = await post({
    message: "  Vợt cho người mới  ",
    history: Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `  ${"ộ".repeat(1000)}  `,
    })),
  }, { headers: { "X-Request-Id": "client-chosen-id" } });

  assert.equal(response.status, 200);
  const requestId = response.headers.get("x-request-id");
  assert.match(requestId, uuid);
  assert.equal(response.headers.get("access-control-allow-origin"), env.CLIENT_URL);
  assert.match(response.headers.get("access-control-expose-headers"), /X-Request-Id/i);
  const { data: { feedbackToken, ...data }, success } = await response.json();
  assert.match(feedbackToken, /^[a-f0-9]{64}$/);
  assert.deepEqual({ success, data }, { success: true, data: { requestId, ...reply } });
  assert.equal(service.mock.callCount(), 1);
  const [input, context] = service.mock.calls[0].arguments;
  assert.equal(input.message, "Vợt cho người mới");
  assert.deepEqual(input.history.map(({ role }) => role), ["user", "assistant", "user", "assistant", "user", "assistant"]);
  assert.ok(input.history.every(({ content }) => content === "ộ".repeat(1000)));
  assert.equal(context.requestId, requestId);
  assert.ok(context.signal instanceof AbortSignal);
  const event = JSON.parse(logs.mock.calls[0].arguments[0]);
  assert.deepEqual(event, { event: "rag.chat", requestId, status: 200, durationMs: event.durationMs });
  assert.ok(event.durationMs >= 0);
});

test("rejects invalid inputs before calling the service", async (t) => {
  const service = t.mock.fn(async () => reply);
  const { post } = await listen(t, createApp({ ragChat: service }));
  const invalid = [
    {},
    { message: "  " },
    { message: 42 },
    { message: "a".repeat(1001) },
    { message: "ok", systemPrompt: "extra field" },
    { message: "ok", history: [{ role: "system", content: "ok" }] },
    { message: "ok", history: [{ role: "assistant", content: "a".repeat(1001) }] },
    { message: "ok", history: [{ role: "user", content: "ok", extra: true }] },
    { message: "ok", history: Array(7).fill({ role: "user", content: "ok" }) },
    { message: "ok", history: null },
  ];
  for (const body of invalid) {
    await expectChatError(await post(body), 400, "VALIDATION_ERROR");
  }
  assert.equal(service.mock.callCount(), 0);
});

test("rejects malformed JSON, oversized payloads, and unsupported content", async (t) => {
  const service = t.mock.fn(async () => reply);
  const { post } = await listen(t, createApp({ ragChat: service }));
  await expectChatError(await post('{"message":'), 400, "VALIDATION_ERROR");
  await expectChatError(await post({ message: "a".repeat(48 * 1024) }), 413, "PAYLOAD_TOO_LARGE");
  await expectChatError(await post("message=ok", {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  }), 415, "UNSUPPORTED_MEDIA_TYPE");
  await expectChatError(await post({ message: "ok" }, {
    headers: { "Content-Encoding": "gzip" },
  }), 415, "UNSUPPORTED_MEDIA_TYPE");
  assert.equal(service.mock.callCount(), 0);
});

test("limits chat requests per IP before parsing and includes retry headers", async (t) => {
  const service = t.mock.fn(async () => reply);
  const { post, health } = await listen(t, createApp({ ragChat: service }));
  for (let i = 0; i < env.RAG_CHAT_RATE_LIMIT; i++) {
    const response = await post({ message: "ok" });
    assert.equal(response.status, 200);
    await response.json();
  }
  const response = await post("{");
  assert.ok(Number(response.headers.get("retry-after")) > 0);
  assert.ok(response.headers.get("ratelimit"));
  await expectChatError(response, 429, "TOO_MANY_REQUESTS");
  assert.equal(service.mock.callCount(), env.RAG_CHAT_RATE_LIMIT);
  assert.equal((await health()).status, 200);
});

test("returns 504 and aborts the service at the deadline even if it keeps waiting", async (t) => {
  let serviceSignal;
  const { post } = await listen(t, createApp({
    ragChat: (_input, { signal }) => {
      serviceSignal = signal;
      return new Promise(() => {});
    },
  }));
  const response = await post({ message: "ok" }, { signal: AbortSignal.timeout(5000) });
  await expectChatError(response, 504, "RAG_TIMEOUT");
  assert.equal(serviceSignal.aborted, true);
});

test("aborts the service and logs the request when the client disconnects", { timeout: 5000 }, async (t) => {
  const logs = t.mock.method(console, "info", () => {});
  const started = Promise.withResolvers();
  const aborted = Promise.withResolvers();
  const { post } = await listen(t, createApp({
    ragChat: (_input, { requestId, signal }) => {
      signal.addEventListener("abort", () => aborted.resolve(requestId), { once: true });
      started.resolve();
      return new Promise(() => {});
    },
  }));
  const controller = new AbortController();
  const result = assert.rejects(post({ message: "ok" }, { signal: controller.signal }), { name: "AbortError" });
  await started.promise;
  controller.abort();
  await result;
  const requestId = await aborted.promise;
  const event = JSON.parse(logs.mock.calls[0].arguments[0]);
  assert.equal(event.requestId, requestId);
  assert.equal(event.status, null);
});

test("sanitizes provider failures, malformed content and configuration secrets", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const errors = t.mock.method(console, "error", () => {});
  const content = "week12-private-message";
  const { post } = await listen(t, createApp({
    ragChat: ({ history }) => {
      const details = `upstream error with ${content} and ${env.RAG_LLM_API_KEY}`;
      if (!history.length) throw new RagChatUnavailableError(details);
      throw new Error(details);
    },
  }));
  const outcomes = [
    await expectChatError(await post(`{"message":"${content}"`), 400, "VALIDATION_ERROR"),
    await expectChatError(await post({ message: content }), 503, "RAG_UNAVAILABLE"),
    await expectChatError(await post({ message: content, history: [{ role: "user", content }] }), 500, "INTERNAL_ERROR"),
  ];
  const ids = outcomes.map(({ error }) => error.requestId);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(info.mock.calls.map(({ arguments: [line] }) => JSON.parse(line).requestId), ids);
  assert.equal(errors.mock.callCount(), 0);
  const captured = JSON.stringify([outcomes, info.mock.calls.map(({ arguments: args }) => args)]);
  assert.ok(!captured.includes(content));
  assert.ok(!captured.includes(env.RAG_LLM_API_KEY));
});
