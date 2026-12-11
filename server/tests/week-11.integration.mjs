import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { checkoutUnitPrice } from "../dist/modules/checkout/checkout-price.js";
import { loadRagLiveProducts } from "../dist/modules/rag/rag-live-products.js";

const uri = process.env.TEST_MONGODB_URI;
assert.ok(uri, "Set TEST_MONGODB_URI to an isolated MongoDB server.");
process.env.MONGODB_URI = uri;
process.env.JWT_ACCESS_SECRET = randomUUID();
process.env.JWT_REFRESH_SECRET = randomUUID();
process.env.RAG_MODE = "catalog";
process.env.RAG_CHAT_RATE_LIMIT = "20";
const { retrieve } = await import("../dist/modules/rag/retrieval.js");
const { createApp } = await import("../dist/app.js");

test("Week 11 RAG live SKU lookup", async (t) => {
  const dbName = `test_week11_${randomUUID().replaceAll("-", "")}`;
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false });
  t.after(async () => {
    try {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  const { db } = mongoose.connection;
  const products = db.collection("products");
  const categories = db.collection("categories");
  const brands = db.collection("brands");
  const { insertedId: category } = await categories.insertOne({ name: "Giày", slug: "giay", status: "active" });
  const { insertedId: brand } = await brands.insertOne({ name: "Victor", slug: "victor", status: "active" });
  const { insertedId: deletedCategory } = await categories.insertOne({ status: "active", deletedAt: new Date() });
  const { insertedId: inactiveBrand } = await brands.insertOne({ status: "inactive" });
  const missingId = new mongoose.Types.ObjectId();
  const variant = (sku, size, colorName, stock, prices = {}) => ({
    sku, attributes: [{ key: "size", label: "Size", value: size }], colorName, stock, ...prices,
  });
  const item = (slug, fields = {}) => ({
    slug, name: slug, category, brand, status: "active", basePrice: 200000, salePrice: 160000,
    variants: [variant(slug.toUpperCase(), "42", "Đen", 2)], ...fields,
  });
  const { insertedIds } = await products.insertMany([
    item("shoe", { variants: [
      variant("SHOE-42", "42", "Đen", 0, { salePrice: 130000 }),
      variant("SHOE-43", "43", "Đen", 4),
      variant("SHOE-WHITE-42", "42", "Trắng", 2, { price: 120000 }),
    ] }),
    item("zero-price", { variants: [variant("FREE-42", "42", "Đen", 2, { salePrice: 0 })] }),
    item("deleted-product", { deletedAt: new Date() }),
    item("inactive-product", { status: "inactive" }),
    item("draft-product", { status: "draft" }),
    item("deleted-category", { category: deletedCategory }),
    item("inactive-brand", { brand: inactiveBrand }),
    item("missing-category", { category: missingId }),
    item("missing-brand", { brand: missingId }),
    item("irrelevant-public"),
  ]);
  const shoeId = insertedIds[0].toHexString();
  const freeId = insertedIds[1].toHexString();

  await t.test("keeps candidate rank and removes duplicate, stale and nonpublic IDs", async () => {
    const ranked = [
      freeId.toUpperCase(), insertedIds[2].toHexString(), shoeId, freeId,
      ...[3, 4, 5, 6, 7, 8].map((index) => insertedIds[index].toHexString()),
      missingId.toHexString(), "invalid-id",
    ];
    assert.deepEqual((await loadRagLiveProducts(ranked)).map(({ productId }) => productId), [freeId, shoeId]);
    assert.deepEqual(await loadRagLiveProducts([]), []);
    assert.deepEqual(await loadRagLiveProducts(["invalid-id"]), []);
  });

  await t.test("reads price per SKU with checkout rules including an explicit zero discount", async () => {
    for (const productId of [shoeId, freeId]) {
      const raw = await products.findOne({ _id: new mongoose.Types.ObjectId(productId) });
      const [current] = await loadRagLiveProducts([productId]);
      assert.equal(current.sourceUrl, `/products/${raw.slug}`);
      assert.deepEqual(current.liveVariants, raw.variants.map((variant) => ({
        sku: variant.sku, effectivePrice: checkoutUnitPrice(raw, variant), stock: variant.stock,
      })));
    }
    const [free] = await loadRagLiveProducts([freeId], { maxPrice: 0 });
    assert.equal(free.liveVariants[0].effectivePrice, 0);
  });

  await t.test("requires all price, availability, SKU and attribute conditions on one variant", async () => {
    const filters = { brandSlug: "victor", categorySlug: "giay", inStock: true,
      minPrice: 110000, maxPrice: 140000, variantAttributes: { size: "42" } };
    assert.deepEqual(await loadRagLiveProducts([shoeId], { ...filters, colorName: "Đen" }), []);
    assert.deepEqual(await loadRagLiveProducts([shoeId], { ...filters, sku: "SHOE-43" }), []);
    assert.deepEqual(await loadRagLiveProducts([shoeId], { ...filters, variantAttributes: { size: "43" } }), []);
    assert.deepEqual(await loadRagLiveProducts([shoeId], { ...filters, brandSlug: "yonex" }), []);
    assert.deepEqual(await loadRagLiveProducts([shoeId], { ...filters, categorySlug: "vot" }), []);
    const [current] = await loadRagLiveProducts([shoeId], { ...filters, sku: " shoe-white-42 ", colorName: "Trắng" });
    assert.deepEqual(current.liveVariants, [{ sku: "SHOE-WHITE-42", effectivePrice: 120000, stock: 2 }]);
  });

  await t.test("retrieval returns only eligible 2XL apparel SKUs", async () => {
    const { insertedId: apparel } = await categories.insertOne({ name: "Áo", slug: "ao", status: "active" });
    await products.insertMany([
      item("ao-victor-a", { category: apparel, name: "Áo Victor A", variants: [
        variant("A-XL", "XL", "Đen", 4), variant("A-2XL", "2XL", "Đen", 2),
      ] }),
      item("ao-victor-b", { category: apparel, name: "Áo Victor B", variants: [
        variant("B-XL", "XL", "Đen", 3), variant("B-2XL", "2XL", "Đen", 0),
      ] }),
    ]);
    const result = await retrieve({ query: "Áo Victor size 2XL", topK: 5, filters: {} }, AbortSignal.timeout(5000), "catalog");
    assert.equal(result.filters.variantAttributes.size, "2XL");
    assert.deepEqual(result.candidates.map(({ slug, liveVariants }) => [slug, liveVariants.map(({ sku }) => sku)]), [
      ["ao-victor-a", ["A-2XL"]],
    ]);
  });

  await t.test("retrieval API distinguishes invalid category attributes from valid filters with zero matches", async () => {
    await categories.updateOne({ _id: category }, { $set: { attributes: [
      { key: "size", scope: "variant", filterable: true, options: ["42", "43", "44"] },
      { key: "material", scope: "specification", filterable: true, options: ["mesh"] },
      { key: "internalTag", scope: "variant", filterable: false, options: [] },
    ] } });
    await categories.insertOne({ slug: "vot", status: "active", attributes: [
      { key: "weightClass", scope: "variant", filterable: true, options: ["4U"] },
    ] });
    await categories.insertOne({ slug: "giay-thu-nghiem", status: "active", attributes: [
      { key: "size", scope: "variant", filterable: true, options: ["42"] },
    ] });

    const server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    const endpoint = `http://127.0.0.1:${server.address().port}/api/rag/retrieve`;
    const post = async (filters, query = "Giày Victor") => {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, filters }),
      });
      return { status: response.status, body: await response.json() };
    };

    for (const variantAttributes of [{ unknownAttribute: "42" }, { material: "mesh" }, { internalTag: "x" },
      { size: "99" }, { weightClass: "4U" }]) {
      const { status, body } = await post({ categorySlug: "giay", variantAttributes });
      assert.equal(status, 400, JSON.stringify(variantAttributes));
      assert.equal(body.error.code, "VALIDATION_ERROR");
    }
    assert.equal((await post({ variantAttributes: { weightClass: "4U" } })).status, 400);
    assert.equal((await post({ variantAttributes: { size: "42", weightClass: "4U" } }, "Cầu lông")).status, 400);

    const live = await post({ categorySlug: "giay", variantAttributes: { size: "42" }, sku: "SHOE-WHITE-42", inStock: true });
    assert.equal(live.status, 200);
    assert.deepEqual(live.body.data.candidates.flatMap(({ liveVariants }) => liveVariants), [
      { sku: "SHOE-WHITE-42", effectivePrice: 120000, stock: 2 },
    ]);

    const noInStock = await post({ categorySlug: "giay", variantAttributes: { size: "44" }, inStock: true });
    assert.equal(noInStock.status, 200);
    assert.deepEqual(noInStock.body.data.candidates, []);
    const emptyCategory = await post({ categorySlug: "giay-thu-nghiem", variantAttributes: { size: "42" } });
    assert.equal(emptyCategory.status, 200);
    assert.deepEqual(emptyCategory.body.data.candidates, []);
  });

  await t.test("rechecks price, availability, slug and visibility after candidate ranking", async () => {
    const ranked = [shoeId];
    const filters = { sku: "SHOE-43", inStock: true };
    const [before] = await loadRagLiveProducts(ranked, filters);
    assert.equal(before.path, "/products/shoe");
    await products.updateOne({ _id: insertedIds[0] }, {
      $set: { slug: "shoe-new", "variants.1.salePrice": 149000, "variants.1.stock": 1 },
    });
    const [after] = await loadRagLiveProducts(ranked, filters);
    assert.equal(after.path, "/products/shoe-new");
    assert.deepEqual(after.liveVariants, [{ sku: "SHOE-43", effectivePrice: 149000, stock: 1 }]);
    await products.updateOne({ _id: insertedIds[0] }, { $set: { "variants.1.stock": 0 } });
    assert.deepEqual(await loadRagLiveProducts(ranked, filters), []);
    const [soldOut] = await loadRagLiveProducts(ranked, { sku: filters.sku });
    assert.equal(soldOut.liveVariants[0].stock, 0);
    await brands.updateOne({ _id: brand }, { $set: { status: "inactive" } });
    assert.deepEqual(await loadRagLiveProducts(ranked), []);
  });
});
