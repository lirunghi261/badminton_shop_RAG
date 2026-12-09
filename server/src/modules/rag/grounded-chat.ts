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
    const result = await search({query, topK:3, filters:{}},signal);
    if (!result.candidates.length) {
      const {filters} = result;
      if (filters.maxPrice !== undefined) {
        return {
          answer: `Mình chưa tìm thấy sản phẩm khớp yêu cầu trong mức tối đa ${filters.maxPrice.toLocaleString("vi-VN")} đồng. Bạn muốn đổi ngân sách hay xem hãng khác?`,
          citedProducts: [], needsClarification: true, missingFields: ["budget"], filters,
        };
      }
      return {...clarify(), filters};
    }
    const context = result.candidates.map(p => ({
      name:p.name, facts:[...p.facts, ...p.liveVariants.map(v =>
        `SKU ${v.sku}: ${v.effectivePrice.toLocaleString("vi-VN")} đồng, còn ${v.stock}.`)],
    }));
    const evidence = context.map((item, source) => ({
      source, name: item.name, facts: item.facts.map((text, index) => ({ index, text })),
    }));
    const choices = await select(query,evidence,signal);
    const used = new Set<number>();
    const answers = [];
    const citedProducts = [];
    for (const {source,facts} of choices) {
      const item = context[source];
      const cited = result.candidates[source];
      if (!item || !cited || used.has(source) || !facts.length || facts.some(i => !item.facts[i])) continue;
      used.add(source);
      answers.push(`${item.name} — ${[...new Set(facts)].map(i => item.facts[i]).join(". ")}`);
      citedProducts.push(cited);
    }
    return answers.length ? {answer:answers.join("\n"), citedProducts, filters:result.filters, needsClarification:false, missingFields:[]} : clarify();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new RagChatUnavailableError();
  }
 };
}
