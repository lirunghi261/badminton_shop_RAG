import { Router } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ragChatHandlers, type RagChatService } from "./rag-chat.js";
import { previewRagData } from "./rag.controller.js";

export function createRagChatRouter(service?: RagChatService) {
  const router = Router();
  router.post("/chat", ...ragChatHandlers(service));
  return router;
}

export const ragRouter = Router();

ragRouter.get("/preview", asyncHandler(previewRagData));
