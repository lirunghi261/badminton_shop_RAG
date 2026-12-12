import { randomUUID } from "node:crypto";
import { json, type ErrorRequestHandler, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../../config/env.js";
import type { RagLiveProduct } from "./rag-live-products.js";
import { signRagFeedback } from "./rag-feedback.js";

const chatText = z.string().trim().min(1).max(1000);
const chatInputSchema = z.strictObject({
  message: chatText,
  history: z.array(z.strictObject({
    role: z.enum(["user", "assistant"]),
    content: chatText,
  })).max(6).default([]),
});

interface RagChatResult {
  filters?: object;
  timings?: { retrievalMs: number; llmMs?: number };
  answer: string;
  citedProducts: RagLiveProduct[];
  needsClarification: boolean;
  missingFields: string[];
}

export type RagChatService = (
  input: z.infer<typeof chatInputSchema>,
  context: { requestId: string; signal: AbortSignal },
) => Promise<RagChatResult>;

export class RagChatUnavailableError extends Error {}

const trackChatRequest: RequestHandler = (_request, response, next) => {
  const requestId = response.get("X-Request-Id") ?? randomUUID();
  const startedAt = performance.now();
  response.set({
    "X-Request-Id": requestId,
    "Cache-Control": "no-store",
    "Access-Control-Expose-Headers": "X-Request-Id, RateLimit, RateLimit-Policy, Retry-After",
  });

  const log = (status: number | null) => {
    console.info(JSON.stringify({
      event: "rag.chat",
      requestId,
      status,
      durationMs: Math.round(performance.now() - startedAt),
    }));
  };
  response.once("finish", () => log(response.statusCode));
  response.once("close", () => {
    if (!response.writableFinished) log(null);
  });
  next();
};

function sendChatError(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({
    success: false,
    error: { code, message, requestId: response.get("X-Request-Id") },
  });
}

const requireJson: RequestHandler = (request, response, next) => {
  if (request.is("application/json") === false) {
    sendChatError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "Yêu cầu chat phải dùng JSON.");
    return;
  }
  next();
};

const handleChatError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.destroyed) return;
  if (response.headersSent) {
    next(error);
    return;
  }
  switch (error?.type) {
    case "entity.too.large":
      sendChatError(response, 413, "PAYLOAD_TOO_LARGE", "Dữ liệu chat vượt quá kích thước cho phép.");
      break;
    case "encoding.unsupported":
    case "charset.unsupported":
      sendChatError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "Định dạng JSON không được hỗ trợ.");
      break;
    case "entity.parse.failed":
    case "request.size.invalid":
      sendChatError(response, 400, "VALIDATION_ERROR", "Dữ liệu chat không hợp lệ.");
      break;
    default:
      sendChatError(response, 500, "INTERNAL_ERROR", "Đã xảy ra lỗi máy chủ.");
  }
};

function executeChat(service: RagChatService | undefined, timeoutMs: number): RequestHandler {
  return async (request, response) => {
    const input = chatInputSchema.safeParse(request.body);
    if (!input.success) {
      sendChatError(response, 400, "VALIDATION_ERROR", "Dữ liệu chat không hợp lệ.");
      return;
    }
    if (!service) {
      sendChatError(response, 503, "RAG_UNAVAILABLE", "Dịch vụ tư vấn chưa sẵn sàng.");
      return;
    }

    const requestId = response.get("X-Request-Id")!;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = Symbol("chat deadline");
    const clientClosed = Symbol("client disconnected");
    const onClose = () => controller.abort(clientClosed);
    const cancelled = new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    response.once("close", onClose);
    const timer = setTimeout(() => controller.abort(timeout), timeoutMs);

    try {
      const result = await Promise.race([
        cancelled,
        Promise.resolve().then(() => service(input.data, { requestId, signal })),
      ]);
      const { answer, citedProducts, needsClarification, missingFields, filters, timings } = result;
      response.json({ success: true, data: {
        requestId, answer, citedProducts, needsClarification, missingFields, filters, timings,
        feedbackToken: signRagFeedback(requestId),
      } });
    } catch (error) {
      if (response.destroyed || signal.reason === clientClosed) return;
      if (signal.reason === timeout) {
        sendChatError(response, 504, "RAG_TIMEOUT", "Dịch vụ tư vấn phản hồi quá chậm.");
      } else if (error instanceof RagChatUnavailableError) {
        sendChatError(response, 503, "RAG_UNAVAILABLE", "Dịch vụ tư vấn chưa sẵn sàng.");
      } else {
        throw error;
      }
    } finally {
      clearTimeout(timer);
      response.off("close", onClose);
    }
  };
}

export function ragChatHandlers(service?: RagChatService) {
  return [
    trackChatRequest,
    rateLimit({
      windowMs: 60_000,
      limit: env.RAG_CHAT_RATE_LIMIT,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_request, response) => {
        sendChatError(response, 429, "TOO_MANY_REQUESTS", "Bạn đã gửi quá nhiều tin nhắn. Vui lòng thử lại sau.");
      },
    }),
    requireJson,
    json({ limit: "48kb", inflate: false }),
    executeChat(service, env.RAG_CHAT_TIMEOUT_MS),
    handleChatError,
  ];
}
