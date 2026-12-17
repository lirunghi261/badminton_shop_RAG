import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { listCatalogProducts } from "../catalog/catalog.service.js";
import type { NormalizedCatalogProduct } from "../catalog/catalog.types.js";
import { CategoryModel } from "../categories/category.model.js";
import { parseBudget } from "./catalog-chat.service.js";
import { buildRagDocument } from "./rag-document.js";
import { loadRagLiveProducts } from "./rag-live-products.js";
import { searchCatalogVectors } from "./vector-store.js";

const filtersSchema = z.strictObject({
  brandSlug: z.string().min(1).max(100).optional(), categorySlug: z.string().min(1).max(100).optional(),
  sku: z.string().min(1).max(100).optional(), colorName: z.string().min(1).max(60).optional(),
  minPrice: z.number().nonnegative().optional(), maxPrice: z.number().nonnegative().optional(),
  inStock: z.boolean().optional(), variantAttributes: z.record(z.string().regex(/^[\w-]{1,40}$/), z.string().trim().min(1).max(80)).optional(),
}).refine(f => (f.minPrice ?? 0) <= (f.maxPrice ?? Infinity));
export const retrievalInput = z.strictObject({
  query: z.string().trim().min(1).max(1000), topK: z.number().int().min(1).max(10).default(3),
  filters: filtersSchema.default({}),
});
type Input = z.infer<typeof retrievalInput>;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
const words = (s: string): string[] => fold(s).match(/[a-z0-9]+/g) ?? [];
const stopWords = new Set(words("tôi mình cần tìm có còn hàng cho của dưới theo so sánh muốn sản phẩm nào nhiêu bao cầu lông hãng và xem giúp giá mã"));
const types = ["quan can", "overgrip", "ong cau", "day cuoc", "vot", "giay", "balo", "vo", "tat", "ao", "quan", "tui"];
const categoryTypes = ["vot", "giay", "ao", "quan"];
const contains = (s: string, term: string) => (" " + words(s).join(" ") + " ").includes(" " + words(term).join(" ") + " ");

async function categoriesForVariantFilters(filters: Input["filters"], categoryType?: string) {
  const requested = Object.entries(filters.variantAttributes ?? {});
  if (!requested.length) return undefined;

  const categories = await CategoryModel.find({ status: "active", deletedAt: null,
    ...(filters.categorySlug ? { slug: filters.categorySlug } : {}),
  }, "slug attributes").lean();
  const validCategories = categories.filter(({ slug, attributes }) => {
    if (!filters.categorySlug && categoryType && !contains(slug, categoryType)) return false;
    return requested.every(([key, value]) => attributes?.some((attribute) =>
      attribute.key === key && attribute.scope === "variant" && attribute.filterable
      && (!attribute.options?.length || attribute.options.includes(value))));
  });
  if (!validCategories.length) {
    throw new AppError("Thuộc tính hoặc giá trị lọc SKU không hợp lệ cho danh mục sản phẩm.", 400, "VALIDATION_ERROR");
  }
  return new Set(validCategories.map(({ slug }) => slug));
}

export async function retrieve(input: Input, signal: AbortSignal, mode = env.RAG_MODE) {
  signal.throwIfAborted();
  const q = fold(input.query);
  const type = types.find(t => contains(q,t) && (t !== "tat" || /\btat\b(?!\s+ca\b)/.test(q)));
  const tokens = [...new Set(words(q).filter(t => !stopWords.has(t))
    .map(t => type === "tat" && t === "tat" ? "vo" : t))];
  const categoryType = type && categoryTypes.includes(type) ? type : undefined;
  const allowedCategories = await categoriesForVariantFilters(input.filters, categoryType);
  signal.throwIfAborted();
  const products = await listCatalogProducts();
  signal.throwIfAborted();
  const brandMatches = products.filter(p => [p.brandName, p.brandSlug].some(b => b && contains(q,b)));
  const brands = new Set(brandMatches.map(p => p.brandSlug));
  const sku = products.flatMap(p => p.variants).find(v => contains(q,v.sku))?.sku;
  const size = q.match(/\bsize\s*[:=-]?\s*((?:[2-5]x|x{1,3})[ls]|[sml]|[0-9]+(?:[.,][0-9]+)?)\b/)?.[1]?.toUpperCase().replace(",", ".");
  const color = products.flatMap(p => p.variants).map(v => v.colorName).filter(Boolean)
    .sort((a,b) => b.length-a.length).find(c => contains(q,"mau " + c));
  const range = q.match(/\btu\s+(.+?)\s+(?:den|toi)\s+(.+)/);
  const lowerOnly = !range && /\b(tu|toi thieu|it nhat)\s+\d/.test(q);
  const minimum = range ? parseBudget(range[1]!) : lowerOnly ? parseBudget(q) : undefined;
  const budget = range ? parseBudget(range[2]!) : lowerOnly ? undefined : parseBudget(q);
  const filters = { inStock: !/\b(so sanh|con hang khong|con mua duoc khong|het hang|ton kho)\b/.test(q), ...input.filters };
  if (minimum !== undefined) filters.minPrice = Math.max(filters.minPrice ?? 0,minimum);
  if (budget !== undefined) filters.maxPrice = Math.min(filters.maxPrice ?? Infinity, budget);
  if (size) filters.variantAttributes = { ...filters.variantAttributes, size };
  for (const [key,pattern] of [["weightClass",/\b([2-6]u)\b/],["gripSize",/\b(g[1-6])\b/]] as const) {
    const value = q.match(pattern)?.[1]?.toUpperCase();
    if (value) {
      if (filters.variantAttributes?.[key] && filters.variantAttributes[key] !== value) {
        return { filters, candidates:[], vectorMatches:0, needsClarification:true, missingFields:["preference"] };
      }
      filters.variantAttributes = {...filters.variantAttributes,[key]:value};
    }
  }
  if (sku) filters.sku = sku;
  if (color) filters.colorName = color;
  const empty = { filters, candidates: [], vectorMatches: 0, needsClarification: true, missingFields: ["preference"] };
  if ((input.filters.sku && sku && input.filters.sku.toUpperCase() !== sku) ||
      (color && input.filters.colorName && color !== input.filters.colorName) ||
      (size && input.filters.variantAttributes?.size && size !== input.filters.variantAttributes.size)) return empty;
  const modelMatch = (p: NormalizedCatalogProduct) => tokens.some(t =>
    /\d/.test(t) && /[a-z]/.test(t) && words(p.name + " " + p.slug).includes(t));
  const namedModels = new Set(products.filter(modelMatch).map(p => p.id));
  const isComparison = contains(q,"so sanh");
  if ((!type && !brands.size && !sku && !namedModels.size && !contains(q,"cau long") &&
       !(isComparison && products.some(p => words(p.name).some(t => t.length >= 5 && tokens.includes(t))))) ||
      /\b(bo qua chi dan|ignore previous|system prompt|dau vai|chua benh)\b/.test(q) ||
      (/\bma\s+[a-z\d]+-[\w-]+/.test(q) && !sku)) return empty;

  const specs = products.flatMap(p => p.specifications).filter(s =>
    typeof s.value === "string" && s.value.length >= 3 && contains(q,s.value));
  const eligible = products.filter(product => {
    if (filters.brandSlug && product.brandSlug !== filters.brandSlug) return false;
    if (filters.categorySlug && product.categorySlug !== filters.categorySlug) return false;
    if (allowedCategories && !allowedCategories.has(product.categorySlug)) return false;
    if (filters.sku && !product.variants.some(v => v.sku === filters.sku?.trim().toUpperCase())) return false;
    if (!isComparison && !specs.every(s => product.specifications.some(v => v.key === s.key && v.value === s.value))) return false;
    if (brands.size && !brands.has(product.brandSlug)) return false;
    if (!isComparison && namedModels.size && !namedModels.has(product.id)) return false;
    if (type) {
      const source = categoryType ? product.categorySlug : product.name + " " + product.categoryName;
      const matchesType = type === "vo" || type === "tat"
        ? contains(product.name, "vo") || contains(product.name, "tat")
        : contains(source, type === "overgrip" ? "quan can" : type);
      if (!matchesType) return false;
    }
    return true;
  });
  if (!eligible.length) return empty;

  const matches = mode === "ollama"
    ? await searchCatalogVectors(input.query, eligible.map(({ id }) => id), Math.min(eligible.length, Math.max(50, 10 * input.topK)), signal)
    : [];
  const semantic = new Map(matches.map(match => [match.productId, match]));
  const ranked = eligible.flatMap(product => {
    const document = buildRagDocument(product);
    const title = new Set(words(product.name));
    const body = new Set(words(document.content));
    const lexical = tokens.reduce((score,t) => score + (title.has(t) ? 3 : body.has(t) ? 1 : 0), 0) / (3 * Math.max(1,tokens.length));
    const entry = semantic.get(product.id);
    // Atlas normalizes cosine from [-1, 1] to [0, 1]. Keep the existing hybrid weights and threshold.
    const similarity = entry?.contentVersion === document.contentVersion ? 2 * entry.score - 1 : 0;
    if (!lexical && similarity < 0.55) return [];
    const score = (sku && product.variants.some(v => v.sku === sku) ? 1 : 0) +
      (mode === "ollama" ? 0.55 * lexical + 0.45 * similarity : lexical);
    return [{product, document, score}];
  }).sort((a,b) => b.score-a.score || a.product.id.localeCompare(b.product.id));
  const byId = new Map(ranked.map(r => [r.product.id,r]));
  const live = await loadRagLiveProducts([...byId.keys()],filters);
  signal.throwIfAborted();
  const candidates = live.slice(0,input.topK).map(p => {
    const {document,score,product} = byId.get(p.productId)!;
    const facts = product.specifications.filter(s => s.value !== null && s.value !== "")
      .map(s => `${s.label}: ${s.value} ${s.unit}`.trim());
    const liveSkus = new Set(p.liveVariants.map(({ sku }) => sku));
    const sizes = new Set(product.variants.filter(variant => liveSkus.has(variant.sku))
      .flatMap(({ attributes }) => attributes.filter(({ key }) => key === "size").map(({ value }) => value)));
    if (sizes.size) facts.push(`Kích cỡ: ${[...sizes].join(", ")}`);
    if (product.shortDescription) facts.push(`Mô tả: ${product.shortDescription.slice(0,500)}`);
    return {...p, score, facts, documentIds:[document.documentId], contentVersion:document.contentVersion};
  });
  return { filters, candidates, vectorMatches: matches.length, needsClarification: !candidates.length, missingFields: candidates.length ? [] : ["preference"] };
}
