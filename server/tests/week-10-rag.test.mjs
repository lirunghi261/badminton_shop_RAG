import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildRagDocument, planRagSync, ragDocumentSchema } from "../dist/modules/rag/rag-document.js";

const ragFiles = new URL("../../docs/rag/", import.meta.url);
const boilerplate = /Thương hiệu chính hãng trong danh mục cầu lông\.|Có SKU và tồn kho riêng|Giá bán là dữ liệu tham khảo|Xem nguồn tham khảo tại ShopVNB/u;

test("cleans seed descriptions and keeps product-specific facts, identity and variants", () => {
  const product = {
    id: "000000000000000000000001",
    categoryId: "000000000000000000000002",
    brandId: "000000000000000000000003",
    slug: "vot-thu",
    name: "Vợt thử",
    categoryName: "Vợt",
    brandName: "Thương hiệu thử",
    shortDescription: "Thân vợt dẻo.",
    description: "Giới thiệu Vợt thử Thân vợt dẻo. Có SKU và tồn kho riêng cho từng màu sắc, kích cỡ hoặc thông số. Bảo hành sáu tháng. Xem nguồn tham khảo tại ShopVNB",
    specifications: [{ key: "tension", label: "Mức căng tối đa", value: 28, unit: "lbs" }],
    variants: [{ sku: "TEST-1", colorName: "Xanh", attributes: [], stock: 1 }],
  };
  const document = buildRagDocument(product);
  assert.equal(document.productId, product.id);
  assert.equal(document.sourceUrl, "/products/vot-thu");
  assert.doesNotMatch(document.content, boilerplate);
  assert.match(document.content, /Mô tả ngắn: Thân vợt dẻo\./u);
  assert.match(document.content, /Bảo hành sáu tháng\./u);
  assert.match(document.content, /Mức căng tối đa: 28 lbs/u);
  assert.match(document.content, /SKU TEST-1/u);

  const repeated = buildRagDocument({
    ...product,
    description: "Giới thiệu Vợt thử Thân vợt dẻo. Giá bán là dữ liệu tham khảo tại thời điểm tạo bộ dữ liệu mẫu.",
  });
  assert.equal(repeated.content.match(/Thân vợt dẻo\./gu).length, 1);
  assert.equal(planRagSync([product], [repeated]).actions[0].reason, "content_changed");
  assert.equal(planRagSync([product], [document]).actions[0].reason, "unchanged");
});

test("snapshot keeps one valid source per product and both question sets are disjoint", async () => {
  const read = (file) => readFile(new URL(file, ragFiles), "utf8");
  const { documents } = JSON.parse(await read("week10-products.json"));
  assert.ok(documents.length > 0);
  const slugs = new Set(documents.map((document) => document.slug));
  assert.equal(slugs.size, documents.length);
  assert.equal(new Set(documents.map((document) => document.productId)).size, documents.length);
  for (const document of documents) {
    ragDocumentSchema.parse(document);
    assert.equal(document.status, "active");
    assert.doesNotMatch(document.content, boilerplate);
  }

  const parse = (text) => text.trim().split(/\r?\n/).map(JSON.parse);
  const [tuning, evaluation] = await Promise.all(["tuning", "evaluation"]
    .map(async (split) => parse(await read(`week10-${split}.jsonl`))));
  const questions = [...tuning, ...evaluation];
  assert.ok(questions.length >= 30 && questions.length <= 50);
  assert.equal(new Set(questions.map(({ id }) => id)).size, questions.length);
  assert.equal(new Set(questions.map(({ question }) => question.trim().toLowerCase().normalize("NFC"))).size, questions.length);

  const tuningSlugs = new Set(tuning.flatMap(({ expectedSlugs }) => expectedSlugs));
  assert.ok(evaluation.flatMap(({ expectedSlugs }) => expectedSlugs).every((slug) => !tuningSlugs.has(slug)));
  for (const split of [tuning, evaluation]) {
    assert.ok(split.some(({ expectedSlugs }) => expectedSlugs.length > 0));
    for (const intent of ["missing-data", "out-of-scope"]) {
      assert.ok(split.some((question) => question.intent === intent && question.expectedSlugs.length === 0));
    }
    for (const question of split) {
      assert.ok(question.intent.trim() && question.expectedBehavior.trim());
      assert.ok(question.expectedSlugs.every((slug) => slugs.has(slug)), question.id);
    }
  }
});
