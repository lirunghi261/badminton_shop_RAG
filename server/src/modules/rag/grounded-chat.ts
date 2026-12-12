import { chooseEvidence } from "./model-provider.js";
import { RagChatUnavailableError, type RagChatService } from "./rag-chat.js";
import { retrieve } from "./retrieval.js";

const clarify = () => ({ answer: "Catalog chưa có đủ thông tin để trả lời. Bạn có thể cho biết loại dụng cụ, mã sản phẩm hoặc ngân sách cụ thể hơn không?", citedProducts: [], needsClarification: true, missingFields: ["preference"] });

const followUp = /^(?:(?:còn|vậy)\s+)*(?:size|màu|dưới|tối đa|tối thiểu|ít nhất|từ|ngân sách)(?=\s|:|$)/iu;
// Match monetary amounts only, so model codes, sizes and weights stay in the query.
const amount = /(?<![\p{L}\d-])\d+(?:[.,]\d+)*\s*(?:triệu|tr|nghìn|ngàn|k|m|vnd|đồng|đ|₫)(?:\s+đồng)?(?![\p{L}\d])/iu;
const oldBudget = new RegExp(
  `(?:(?:ngân sách|khoảng|dưới|tối đa|tối thiểu|ít nhất|từ|đến|tới)\\s+)*${amount.source}`,
  "giu",
);

function fold(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

const requestedFields = [
  { question: /\b(muc cang|cang toi da|cang duoc|cang bao nhieu|lbs)\b/, label: /^muc cang\b/ },
  { question: /\b(do cung|than vot cung|than vot deo)\b/, label: /^do cung\b/ },
  { question: /\b(diem can bang|nang dau|nhe dau)\b/, label: /^diem can bang\b/ },
  { question: /\b(chat lieu|vat lieu)\b/, label: /^chat lieu\b/ },
  { question: /\b(bao hanh)\b/, label: /^bao hanh\b/ },
  { question: /\b(cac size|nhung size|size nao|cac kich co|co nhung co)\b/, label: /^kich co\b/ },
  { question: /\b(gia hien tai|gia bao nhieu|con hang khong|het hang|ton kho)\b/, label: /^sku\b/ },
];

function conversationQuery(message: string, history: {role: string; content: string}[]) {
  if (!followUp.test(message)) return message;
  const turns = history.filter(h => h.role === "user").map(h => h.content);
  const topic = turns.findLastIndex(turn => !followUp.test(turn));
  if (topic < 0) return message;
  return [...turns.slice(topic + 1), message].reduce((query, turn) => {
    const prior = amount.test(turn) ? query.replace(oldBudget, " ") : query;
    return `${prior} ${turn}`.replace(/\s+/g, " ").trim();
  }, turns[topic]!).slice(-1000);
}

export function createGroundedChat(search = retrieve, select = chooseEvidence): RagChatService {
 return async ({message,history},{signal}) => {
  try {
    const query = conversationQuery(message, history);
    const retrievalStarted = performance.now();
    const result = await search({query, topK:3, filters:{}},signal);
    const timings = { retrievalMs: Math.round(performance.now() - retrievalStarted) };
    if (!result.candidates.length) {
      const {filters} = result;
      if (filters.maxPrice !== undefined) {
        return {
          answer: `Mình chưa tìm thấy sản phẩm khớp yêu cầu trong mức tối đa ${filters.maxPrice.toLocaleString("vi-VN")} đồng. Bạn muốn đổi ngân sách hay xem hãng khác?`,
          citedProducts: [], needsClarification: true, missingFields: ["budget"], filters, timings,
        };
      }
      return {...clarify(), filters, timings};
    }
    const foldedQuery = fold(query);
    const labels = requestedFields.filter(({ question }) => question.test(foldedQuery)).map(({ label }) => label);
    const evidence = result.candidates.map((product, source) => {
      const facts = [...product.facts, ...product.liveVariants.map(variant =>
        `SKU ${variant.sku}: ${variant.effectivePrice.toLocaleString("vi-VN")} đồng, còn ${variant.stock}`)];
      return {
        source,
        name: product.name,
        facts: facts.map((text, index) => ({ index, text }))
          .filter(({ text }) => !labels.length || labels.some(label => label.test(fold(text).split(":", 1)[0]!)))
          .slice(0, 8)
          .map(({ index, text }) => ({ index, text: text.slice(0, 160) })),
      };
    });
    const availableEvidence = evidence.filter(({ facts }) => facts.length);
    if (!availableEvidence.length) return { ...clarify(), filters: result.filters, timings };

    const llmStarted = performance.now();
    const choices = await select(query, availableEvidence, signal);
    const measured = { ...timings, llmMs: Math.round(performance.now() - llmStarted) };
    const used = new Set<number>();
    const answers = [];
    const citedProducts = [];
    for (const {source,facts} of choices) {
      const item = evidence[source];
      const cited = result.candidates[source];
      if (!item || !cited || used.has(source) || !facts.length) continue;
      const allowed = new Map(item.facts.map(({ index, text }) => [index, text]));
      if (facts.some(index => !allowed.has(index))) continue;
      used.add(source);
      const selected = [...new Set(facts)].map(index => allowed.get(index)!.replace(/[.。]$/, ""));
      answers.push(`${item.name} — ${selected.join(". ")}.`);
      citedProducts.push(cited);
    }
    return answers.length
      ? { answer: answers.join("\n"), citedProducts, filters: result.filters, needsClarification: false, missingFields: [], timings: measured }
      : { ...clarify(), filters: result.filters, timings: measured };
  } catch (error) {
    if (signal.aborted) throw error;
    throw new RagChatUnavailableError();
  }
 };
}
