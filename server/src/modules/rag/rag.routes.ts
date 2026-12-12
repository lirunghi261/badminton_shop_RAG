import { Router } from "express";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { retrieve, retrievalInput } from "./retrieval.js";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ragChatHandlers, type RagChatService } from "./rag-chat.js";
import { previewRagData } from "./rag.controller.js";
import { ragFeedbackHandlers } from "./rag-feedback.js";

export function createRagChatRouter(service?: RagChatService) {
  const router = Router();
  router.post("/chat", ...ragChatHandlers(service));
  router.post("/feedback", ...ragFeedbackHandlers);
  return router;
}

export const ragRouter = Router();

ragRouter.post("/retrieve", rateLimit({windowMs:60000, limit:env.RAG_CHAT_RATE_LIMIT}), asyncHandler(async (req,res) => {
  const input = retrievalInput.parse(req.body);
  const requestId = randomUUID();
  res.set("Cache-Control","no-store");
  const signal = AbortSignal.timeout(env.RAG_CHAT_TIMEOUT_MS);
  try {
    const result = await retrieve(input,signal);
    res.json({success:true,data:{requestId, ...result}});
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 400) throw error;
    res.status(signal.aborted ? 504 : 503).json({success:false,error:{requestId, code:signal.aborted ? "RAG_TIMEOUT" : "RAG_UNAVAILABLE", message:"Chưa truy xuất được catalog."}});
  }
}));

ragRouter.get("/preview", asyncHandler(previewRagData));
