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

const shoeProduct = {
  ...catalogProduct,
  id: "664444444444444444444444",
  slug: "giay-cau-long-yonex-dominant-7",
  name: "Giày cầu lông Yonex Dominant 7",
  categorySlug: "giay-cau-long",
  categoryName: "Giày cầu lông",
};

const bagProduct = {
  ...catalogProduct,
  id: "665555555555555555555555",
  slug: "tui-cau-long-victor-br2205",
  name: "Túi cầu lông Victor BR2205",
  categoryId: "category-bag",
  categorySlug: "tui-vot-cau-long",
  categoryName: "Túi vợt cầu lông",
  basePrice: 1_000_000,
  effectivePrice: 1_000_000,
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

test("catalog chat prioritizes a bag when its description includes the word vợt", async () => {
  let rankedIds;
  const service = createCatalogChatService({
    listProducts: async () => [catalogProduct, bagProduct],
    loadLiveProducts: async (ids, filters) => {
      rankedIds = ids;
      assert.deepEqual(filters, { inStock: true, maxPrice: 1_500_000 });
      return [{
        productId: bagProduct.id,
        slug: bagProduct.slug,
        name: bagProduct.name,
        path: `/products/${bagProduct.slug}`,
        sourceUrl: `/products/${bagProduct.slug}`,
        liveVariants: [{ sku: "VT-BR2205-WHT", effectivePrice: 1_000_000, stock: 7 }],
      }];
    },
  });

  const result = await service(
    { message: "Cần túi 2 vợt có ngăn giày, khoảng 1,5 triệu", history: [] },
    { requestId: "test-request", signal: new AbortController().signal },
  );

  assert.deepEqual(rankedIds, [bagProduct.id]);
  assert.equal(result.needsClarification, false);
  assert.equal(result.citedProducts[0]?.productId, bagProduct.id);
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

test("overgrip and quấn cán find grip tape without including unrelated accessories", async () => {
  const shuttle = {
    ...accessoryProduct,
    id: "665555555555555555555555",
    name: "Ống cầu lông Yonex Aerosensa 30",
  };
  const service = createCatalogChatService({
    listProducts: async () => [catalogProduct, accessoryProduct, shuttle],
    loadLiveProducts: async (ids, filters) => {
      assert.deepEqual(ids, [accessoryProduct.id]);
      assert.deepEqual(filters, { inStock: true, maxPrice: 50_000 });
      return [];
    },
  });

  for (const message of ["Yonex overgrip dưới 50 nghìn", "Quấn cán Yonex dưới 50 nghìn", "Overgrip dưới 50k"]) {
    const result = await service({ message, history: [] }, { requestId: "test", signal: new AbortController().signal });
    assert.deepEqual(result.missingFields, ["budget"]);
  }
});

test("catalog chat recognizes a request for vớ under 200k and excludes other accessories", async () => {
  const sock = {
    ...accessoryProduct,
    id: "666666666666666666666666",
    slug: "vo-cau-long-victor-sk190",
    name: "Vớ cầu lông Victor SK190",
    brandSlug: "victor",
    brandName: "Victor",
  };
  const service = createCatalogChatService({
    listProducts: async () => [catalogProduct, accessoryProduct, sock],
    loadLiveProducts: async (ids, filters) => {
      assert.deepEqual(ids, [sock.id]);
      assert.deepEqual(filters, { inStock: true, maxPrice: 200_000 });
      return [{
        productId: sock.id,
        slug: sock.slug,
        name: sock.name,
        path: `/products/${sock.slug}`,
        sourceUrl: `/products/${sock.slug}`,
        liveVariants: [{ sku: "VT-SK190-BLK", effectivePrice: 105_000, stock: 5 }],
      }];
    },
  });
  for (const message of [
    "Tôi cần mua vớ, bạn cho có thể gợi ý vớ dưới 200k không ?",
    "Gợi ý tất dưới 200k",
  ]) {
    const result = await service({ message, history: [] }, { requestId: "test", signal: new AbortController().signal });
    assert.equal(result.needsClarification, false);
    assert.deepEqual(result.citedProducts.map(({ productId }) => productId), [sock.id]);
  }
});

test("VND prices with grouping and currency suffix reach the live SKU filter", async () => {
  const checkedBudgets = [];
  const service = createCatalogChatService({
    listProducts: async () => [catalogProduct],
    loadLiveProducts: async (_ids, filters) => {
      checkedBudgets.push(filters.maxPrice);
      return [];
    },
  });
  for (const amount of ["1.500.000 đ", "1,500,000 VND", "1500000₫", "0 đồng"]) {
    await service({ message: `Vợt Yonex dưới ${amount}`, history: [] }, { requestId: "test", signal: new AbortController().signal });
  }
  assert.deepEqual(checkedBudgets, [1_500_000, 1_500_000, 1_500_000, 0]);
});

test("direct and follow-up size requests use the live SKU filter and retain the applicable budget", async () => {
  const requests = [];
  const service = createCatalogChatService({
    listProducts: async () => [shoeProduct, catalogProduct],
    loadLiveProducts: async (ids, filters) => {
      requests.push({ ids, filters });
      return [];
    },
  });
  const context = { requestId: "test", signal: new AbortController().signal };
  const history = [
    { role: "user", content: "Tìm giày Yonex dưới 1,8 triệu" },
    { role: "assistant", content: "Bạn có muốn xem size của giày không?" },
  ];
  for (const input of [
    { message: "Giày Yonex size 42 dưới 1,8 triệu", history: [] },
    { message: "Có size 42 không?", history },
    { message: "Còn size 43 dưới 1.500.000 đ không?", history },
  ]) {
    const result = await service(input, context);
    assert.equal(result.needsClarification, true);
    assert.match(result.answer, /đúng size 4[23]/);
  }
  const withoutContext = await service({ message: "Có size 42 không?", history: history.slice(1) }, context);
  assert.equal(withoutContext.needsClarification, true);
  assert.deepEqual(requests, [
    { ids: [shoeProduct.id], filters: { inStock: true, maxPrice: 1_800_000, variantAttributes: { size: "42" } } },
    { ids: [shoeProduct.id], filters: { inStock: true, maxPrice: 1_800_000, variantAttributes: { size: "42" } } },
    { ids: [shoeProduct.id], filters: { inStock: true, maxPrice: 1_500_000, variantAttributes: { size: "43" } } },
  ]);
});
