import { once } from "node:events";
import mongoose from "mongoose";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { createCatalogChatService } from "../modules/rag/catalog-chat.service.js";
import { createGroundedChat } from "../modules/rag/grounded-chat.js";

const cases = [
  { id: "W14-1", message: "Tìm vợt Yonex dưới 2 triệu" },
  { id: "W14-2", message: "So sánh độ cứng của Astrox 100ZZ và Arcsaber 7 Play" },
  { id: "W14-3", message: "Quấn cán Yonex AC102EX còn hàng không?" },
  { id: "W14-4", message: "Dưới 1 nghìn đồng thì sao?", history: [
    { role: "user", content: "Tìm vợt Yonex dưới 2 triệu" },
  ] },
];

function summarize(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return { count: sorted.length, p50: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) ?? null };
}

let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
try {
  await mongoose.connect(env.MONGODB_URI, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10_000,
  });
  const ragChat = env.RAG_MODE === "ollama" ? createGroundedChat() : createCatalogChatService();
  server = createApp({ ragChat }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing benchmark port");
  const url = `http://127.0.0.1:${address.port}/api/rag/chat`;
  const total: number[] = [];
  const retrieval: number[] = [];
  const llm: number[] = [];
  let errors = 0;

  for (const { id, ...body } of [{ ...cases[0]!, id: "warmup" }, ...cases, ...cases]) {
    const started = performance.now();
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(env.RAG_CHAT_TIMEOUT_MS + 5_000),
      });
      const payload = await response.json();
      const totalMs = Math.round(performance.now() - started);
      if (id !== "warmup") {
        if (response.ok) {
          total.push(totalMs);
          if (payload.data.timings?.retrievalMs !== undefined) retrieval.push(payload.data.timings.retrievalMs);
          if (payload.data.timings?.llmMs !== undefined) llm.push(payload.data.timings.llmMs);
        } else {
          errors++;
        }
      }
      console.log(JSON.stringify({
        id, status: response.status, totalMs, ...payload.data?.timings,
        sources: payload.data?.citedProducts.length, errorCode: payload.error?.code,
      }));
    } catch (error) {
      if (id !== "warmup") errors++;
      console.log(JSON.stringify({ id, errorType: error instanceof Error ? error.name : "UnknownError" }));
    }
  }

  console.log(JSON.stringify({
    mode: env.RAG_MODE, samples: cases.length * 2, errors,
    totalMs: summarize(total), retrievalMs: summarize(retrieval), llmMs: summarize(llm),
  }));
  if (errors || (env.RAG_MODE === "ollama" && !llm.length)) process.exitCode = 1;
} catch (error) {
  console.error(`Benchmark interrupted (${error instanceof Error ? error.name : "UnknownError"}).`);
  process.exitCode = 1;
} finally {
  if (server?.listening) {
    await new Promise<void>((resolve) => {
      server!.close(() => resolve());
      server!.closeAllConnections();
    });
  }
  await mongoose.disconnect();
}
