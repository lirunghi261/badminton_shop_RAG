import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), "utf8");
}

const api = read("client/src/api/rag/chat.api.ts");
const panel = read("client/src/components/storefront/AdvisorChatPanel.tsx");
const cartAction = read("client/src/components/storefront/AdvisorCartAction.tsx");
const page = read("client/src/pages/storefront/AiAdvisorPage.tsx");
const serverContract = read("server/src/modules/rag/rag-chat.ts");
const sources = { api, panel, cartAction, page, serverContract };

const checks = [
  {
    name: "No unresolved merge markers",
    passed: Object.values(sources).every((source) => !/^<<<<<<<|^=======|^>>>>>>>/m.test(source)),
  },
  {
    name: "Client posts the typed RAG chat payload",
    passed: /interface RagChatInput[\s\S]*message: string;[\s\S]*history: RagChatHistoryItem\[\]/.test(api)
      && /http\.post<RagChatSuccessResponse>\("\/rag\/chat", input/.test(api),
  },
  {
    name: "Response contract includes answer, citations, and clarification fields",
    passed: /answer: string;/.test(api)
      && /citedProducts: RagCitedProduct\[\];/.test(api)
      && /needsClarification: boolean;/.test(api)
      && /missingFields: string\[\];/.test(api),
  },
  {
    name: "Advisor page no longer substitutes a catalog fetch for chat",
    passed: /<AdvisorChatPanel\s*\/>/.test(page) && !/getStorefrontProducts/.test(page),
  },
  {
    name: "Conversation history is bounded to the server limit",
    passed: /\.slice\(-6\)/.test(panel) && /history: getConversationHistory\(messages\)/.test(panel),
  },
  {
    name: "Citations come from API data and only use a validated server path",
    passed: /citedProducts: reply\.citedProducts/.test(panel)
      && /isSafeProductPath\(product\.path\)/.test(panel)
      && /to=\{product\.path\}/.test(panel),
  },
  {
    name: "Two or three cited products render a live price-and-stock comparison",
    passed: /function ProductComparison/.test(panel)
      && /products\.slice\(0, 3\)/.test(panel)
      && /So sánh \{productsToCompare\.length\} sản phẩm/.test(panel)
      && /Giá từ \{formatCurrency\(comparison\.lowestPrice\)\}/.test(panel)
      && /<ProductComparison products=\{message\.citedProducts\} \/>/.test(panel),
  },
  {
    name: "Each safe source card can load and select a live SKU before adding to cart",
    passed: /<AdvisorCartAction product=\{\{ id: product\.productId, slug: product\.slug, name: product\.name \}\} \/>/.test(panel)
      && /getStorefrontProduct\(product\.slug\)/.test(cartAction)
      && /placeholder="Chọn SKU"/.test(cartAction),
  },
  {
    name: "Loading, slow-request cancellation, and retry states are present",
    passed: /new AbortController\(\)/.test(panel)
      && /postRagChat\(request, controller\.signal\)/.test(panel)
      && /Hủy yêu cầu/.test(panel)
      && /onRetry\(failure\.request\)/.test(panel),
  },
  {
    name: "API errors and missing-information responses are handled distinctly",
    passed: /RAG_UNAVAILABLE/.test(panel)
      && /RAG_TIMEOUT/.test(panel)
      && /message\.needsClarification/.test(panel)
      && /message\.missingFields/.test(panel)
      && /advisor-empty-citations/.test(panel),
  },
  {
    name: "Server contract enforces a six-message history and returns the same response fields",
    passed: /\)\.max\(6\)\.default\(\[\]\)/.test(serverContract)
      && /data: \{ requestId, answer, citedProducts, needsClarification, missingFields(?:, filters)? \}/.test(serverContract),
  },
];

const failed = checks.filter((check) => !check.passed);
const result = {
  suite: "week12-khang-rag-ui-contract",
  mode: "static source contract checks",
  passed: checks.length - failed.length,
  total: checks.length,
  checks,
};

console.log(JSON.stringify(result, null, 2));
if (failed.length) process.exitCode = 1;
