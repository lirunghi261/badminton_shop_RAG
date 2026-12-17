import { listCatalogProducts } from "../catalog/catalog.service.js";
import type { ListCatalogProductsOptions, NormalizedCatalogProduct } from "../catalog/catalog.types.js";
import { RagChatUnavailableError, type RagChatService } from "./rag-chat.js";
import { loadRagLiveProducts, type RagLiveProduct, type RagLiveProductFilters } from "./rag-live-products.js";

const recommendationLimit = 3;
const ignoredTerms = new Set([
  "a", "anh", "ban", "cho", "cua", "de", "em", "giup", "la", "loai", "minh", "mot", "mua", "nao",
  "nguoi", "nhu", "san", "pham", "toi", "tu", "tu van", "va", "voi", "xin", "cau long",
]);

const gripPattern = /\b(?:quan can|overgrips?)\b/;
const sockPattern = /\b(?:vo|tat(?!\s+ca\b))\b/;
const sizeValue = /\bsize\s*[:=-]?\s*(\d{2}(?:[.,]\d+)?|(?:[2-5]x|x{1,3})[ls]|[sml])\b/;
const sizeFollowUp = /^(?:(?:co|con)\s+)?size\b/;

interface CatalogChatDependencies {
  listProducts: (options: ListCatalogProductsOptions) => Promise<NormalizedCatalogProduct[]>;
  loadLiveProducts: (rankedProductIds: readonly string[], filters?: RagLiveProductFilters) => Promise<RagLiveProduct[]>;
}

const productionDependencies: CatalogChatDependencies = {
  listProducts: listCatalogProducts,
  loadLiveProducts: loadRagLiveProducts,
};

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .toLowerCase();
}

function queryTerms(query: string): string[] {
  return [...new Set(normalize(query).match(/[a-z0-9]+/g)?.filter((term) =>
    term.length > 1 && !/^\d+$/.test(term) && !ignoredTerms.has(term)) ?? [])];
}

export function parseBudget(query: string): number | undefined {
  const vnd = query.match(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+)\s*(?:vnd|dong|d|₫)(?![a-z0-9])/);
  const scaled = vnd ? null : query.match(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(trieu|tr|m|nghin|ngan|k)\b/);
  const rawAmount = vnd?.[1] ?? scaled?.[1];
  if (!rawAmount) return undefined;

  const amount = vnd ? Number(rawAmount.replace(/[.,]/g, "")) : Number(rawAmount.replace(",", "."));
  const unit = scaled?.[2];
  const multiplier = vnd ? 1 : unit === "trieu" || unit === "tr" || unit === "m" ? 1_000_000 : 1_000;
  const budget = Math.round(amount * multiplier);
  return Number.isSafeInteger(budget) && budget >= 0 ? budget : undefined;
}

function productText(product: NormalizedCatalogProduct): string {
  return normalize([
    product.name,
    product.slug,
    product.brandName ?? "",
    product.brandSlug,
    product.categoryName ?? "",
    product.categorySlug,
    product.shortDescription,
    product.description,
    ...product.specifications.flatMap((specification) => [specification.label, String(specification.value)]),
    ...product.variants.flatMap((variant) => [variant.sku, variant.colorName]),
  ].join(" "));
}

function scoreProduct(product: NormalizedCatalogProduct, normalizedQuery: string, terms: readonly string[]): number {
  const name = normalize(product.name);
  const text = productText(product);
  let score = name.includes(normalizedQuery) ? 30 : 0;
  if (gripPattern.test(normalizedQuery) && gripPattern.test(name)) score += 10;
  if (sockPattern.test(normalizedQuery) && sockPattern.test(name)) score += 10;

  for (const term of terms) {
    if (name.includes(term)) score += 10;
    else if (text.includes(term)) score += 3;
  }

  if (terms.some((term) => ["vot", "giay", "ao", "quan", "phu", "kien", "tui", "balo", "cuoc"].includes(term))
    && text.includes("cau long")) score += 2;
  return score;
}

function matchesRequestedProductType(product: NormalizedCatalogProduct, query: string, terms: readonly string[]): boolean {
  if (gripPattern.test(query)) return gripPattern.test(normalize(product.name));
  if (sockPattern.test(query)) return sockPattern.test(normalize(product.name));

  // Order matters: a request such as "túi 2 vợt" is for a bag, not a racket.
  // Check the specific carrying-apparel categories before the generic word "vợt".
  const requestedCategory = ["tui", "balo", "vay", "giay", "ao", "quan", "vot"]
    .find((term) => terms.includes(term));
  if (!requestedCategory) return true;
  return normalize(`${product.categorySlug} ${product.categoryName ?? ""}`).includes(requestedCategory);
}

function hasRequestedBrand(candidates: readonly NormalizedCatalogProduct[], terms: readonly string[]): boolean {
  return candidates.some((product) => {
    const brand = normalize(`${product.brandSlug} ${product.brandName ?? ""}`);
    return terms.some((term) => term.length >= 3 && brand.includes(term));
  });
}

function matchesRequestedBrand(product: NormalizedCatalogProduct, terms: readonly string[]): boolean {
  const brand = normalize(`${product.brandSlug} ${product.brandName ?? ""}`);
  return terms.some((term) => term.length >= 3 && brand.includes(term));
}

function hasShoppingIntent(normalizedQuery: string): boolean {
  return gripPattern.test(normalizedQuery)
    || sockPattern.test(normalizedQuery)
    || /\b(vot|giay|ao|quan|phu kien|ong cau|day cuoc|tui|balo|cuoc)\b/.test(normalizedQuery);
}

function clarification(missingFields: string[], answer: string) {
  return {
    answer,
    citedProducts: [],
    needsClarification: true,
    missingFields,
  };
}

function makeAnswer(products: readonly RagLiveProduct[]): string {
  const names = products.map((product) => product.name).join(", ");
  return `Mình tìm thấy ${products.length} sản phẩm còn bán phù hợp: ${names}. Bạn có thể mở từng thẻ nguồn để xem biến thể, giá và tồn kho hiện tại.`;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason;
}

export function createCatalogChatService(
  dependencies: CatalogChatDependencies = productionDependencies,
): RagChatService {
  return async (input, { signal }) => {
    const message = normalize(input.message);
    const size = message.match(sizeValue)?.[1]?.toUpperCase().replace(",", ".");
    const previousQuery = !hasShoppingIntent(message) && size && sizeFollowUp.test(message)
      ? input.history.toReversed()
        .filter(({ role }) => role === "user")
        .map(({ content }) => normalize(content))
        .find(hasShoppingIntent)
      : undefined;
    const normalizedQuery = previousQuery ?? message;
    const budget = parseBudget(message) ?? (previousQuery ? parseBudget(previousQuery) : undefined);
    const terms = queryTerms(normalizedQuery);

    if (!hasShoppingIntent(normalizedQuery)) {
      return clarification(
        ["preference", "budget"],
        "Bạn muốn tìm vợt, giày hay phụ kiện nào? Hãy cho mình biết thêm nhu cầu và ngân sách để gợi ý chính xác hơn.",
      );
    }

    try {
      throwIfAborted(signal);
      const candidates = await dependencies.listProducts({ limit: 60 });
      throwIfAborted(signal);
      const hasBrandConstraint = hasRequestedBrand(candidates, terms);
      const rankedIds = candidates
        .filter((product) => product.totalStock > 0)
        .filter((product) => matchesRequestedProductType(product, normalizedQuery, terms))
        .filter((product) => !hasBrandConstraint || matchesRequestedBrand(product, terms))
        .map((product) => ({ product, score: scoreProduct(product, normalizedQuery, terms) }))
        .filter(({ score }) => score > 0)
        .sort((first, second) => second.score - first.score || first.product.name.localeCompare(second.product.name, "vi"))
        .map(({ product }) => product.id);

      if (!rankedIds.length) {
        return clarification(
          budget !== undefined ? ["preference"] : ["budget", "preference"],
          "Mình chưa tìm thấy sản phẩm đang bán khớp với yêu cầu này. Bạn có thể nói rõ hơn loại sản phẩm hoặc ngân sách không?",
        );
      }

      const citedProducts = (await dependencies.loadLiveProducts(rankedIds, {
        inStock: true,
        ...(budget !== undefined ? { maxPrice: budget } : {}),
        ...(size ? { variantAttributes: { size } } : {}),
      })).slice(0, recommendationLimit);
      throwIfAborted(signal);

      if (!citedProducts.length) {
        if (size) {
          return clarification(["preference"], `Mình chưa tìm thấy sản phẩm còn hàng đúng size ${size} theo yêu cầu. Bạn có thể đổi mẫu hoặc điều chỉnh ngân sách.`);
        }
        return clarification(
          budget !== undefined ? ["budget"] : ["budget", "preference"],
          budget !== undefined
            ? "Các sản phẩm phù hợp hiện không còn trong mức ngân sách này. Bạn có thể tăng ngân sách hoặc đổi ưu tiên không?"
            : "Mình chưa có sản phẩm còn bán phù hợp để trích nguồn. Bạn có thể nêu thêm ngân sách hoặc ưu tiên không?",
        );
      }

      return {
        answer: makeAnswer(citedProducts),
        citedProducts,
        needsClarification: false,
        missingFields: [],
      };
    } catch (error) {
      if (signal.aborted) throw error;
      throw new RagChatUnavailableError();
    }
  };
}
