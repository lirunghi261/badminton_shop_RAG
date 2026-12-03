import { http } from "../core/http";

export type RagChatRole = "user" | "assistant";

export interface RagChatHistoryItem {
  role: RagChatRole;
  content: string;
}

export interface RagCitedVariant {
  sku: string;
  effectivePrice: number;
  stock: number;
}

export interface RagCitedProduct {
  productId: string;
  slug: string;
  name: string;
  path: string;
  sourceUrl: string;
  liveVariants: RagCitedVariant[];
}

export interface RagChatInput {
  message: string;
  history: RagChatHistoryItem[];
}

export interface RagChatData {
  requestId: string;
  answer: string;
  citedProducts: RagCitedProduct[];
  needsClarification: boolean;
  missingFields: string[];
}

export interface RagChatSuccessResponse {
  success: true;
  data: RagChatData;
}

export type RagChatErrorCode =
  | "VALIDATION_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "TOO_MANY_REQUESTS"
  | "RAG_UNAVAILABLE"
  | "RAG_TIMEOUT"
  | "INTERNAL_ERROR";

export interface RagChatErrorResponse {
  success: false;
  error: {
    code: RagChatErrorCode;
    message: string;
    requestId: string;
  };
}

export async function postRagChat(input: RagChatInput, signal?: AbortSignal): Promise<RagChatData> {
  const response = await http.post<RagChatSuccessResponse>("/rag/chat", input, { signal });
  return response.data.data;
}
