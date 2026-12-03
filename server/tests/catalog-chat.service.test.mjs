import assert from "node:assert/strict";
import { test } from "node:test";

const { createCatalogChatService } = await import("../dist/modules/rag/catalog-chat.service.js");

const catalogProduct = {
  id: "661111111111111111111111",
  slug: "vot-cau-long-yonex-astrox-10",
  name: "Vợt cầu lông Yonex Astrox 10",
  brandId: "brand-yonex",
  brandSlug: "yonex",
  brandName: "Yonex",
  categoryId: "category-racket",
  categorySlug: "vot-cau-long",
  categoryName: "Vợt cầu lông",
  basePrice: 939000,
  salePrice: null,
  effectivePrice: 939000,
  shortDescription: "Vợt trợ lực cho người chơi phong trào.",
  description: "Vợt cầu lông Yonex thiên công.",
  specifications: [],
  variants: [{
    id: "variant-astrox",
    sku: "YX-ASTROX10-4U-G5",
    colorName: "Đen xanh",
    colorHex: "#1f2937",
    attributes: [],
    price: 939000,
    salePrice: null,
    effectivePrice: 939000,
    stock: 12,
    imageUrl: "",
  }],
  totalStock: 12,
  primaryImage: null,
  updatedAt: null,
};

const accessoryProduct = {
  ...catalogProduct,
  id: "662222222222222222222222",
  slug: "quan-can-yonex-ac102ex-cai",
  name: "Quấn cán Yonex AC102EX",
  categoryId: "category-accessory",
  categorySlug: "phu-kien-cau-long",
  categoryName: "Phụ kiện cầu lông",
};

const otherBrandRacket = {
  ...catalogProduct,
  id: "663333333333333333333333",
  slug: "vot-cau-long-li-ning-bladex-assassin",
  name: "Vợt cầu lông Li-Ning Bladex Assassin",
  brandId: "brand-li-ning",
  brandSlug: "li-ning",
  brandName: "Li-Ning",
};

test("catalog chat returns live, ranked citations for a product request", async () => {
  let rankedIds;
  let receivedFilters;
  const service = createCatalogChatService({
    listProducts: async () => [catalogProduct, accessoryProduct, otherBrandRacket],
    loadLiveProducts: async (ids, filters) => {
      rankedIds = ids;
      receivedFilters = filters;
      return [{
        productId: catalogProduct.id,
        slug: catalogProduct.slug,
        name: catalogProduct.name,
        path: `/products/${catalogProduct.slug}`,
        sourceUrl: `/products/${catalogProduct.slug}`,
        liveVariants: [{ sku: "YX-ASTROX10-4U-G5", effectivePrice: 939000, stock: 12 }],
      }];
    },
  });

  const result = await service(
    { message: "Tìm vợt Yonex dưới 1,5 triệu", history: [] },
    { requestId: "test-request", signal: new AbortController().signal },
  );

  assert.deepEqual(rankedIds, [catalogProduct.id]);
  assert.deepEqual(receivedFilters, { inStock: true, maxPrice: 1_500_000 });
  assert.equal(result.needsClarification, false);
  assert.deepEqual(result.missingFields, []);
  assert.equal(result.citedProducts[0]?.path, `/products/${catalogProduct.slug}`);
  assert.match(result.answer, /Astrox 10/);
});

test("catalog chat asks for clarification instead of inventing a citation", async () => {
  const service = createCatalogChatService({
    listProducts: async () => {
      throw new Error("Catalog must not be queried for a generic greeting");
    },
    loadLiveProducts: async () => [],
  });

  const result = await service(
    { message: "Xin chào", history: [] },
    { requestId: "test-request", signal: new AbortController().signal },
  );

  assert.equal(result.needsClarification, true);
  assert.deepEqual(result.citedProducts, []);
  assert.deepEqual(result.missingFields, ["preference", "budget"]);
});
