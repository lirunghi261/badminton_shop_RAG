import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), "utf8");
}

const panel = read("client/src/components/storefront/AdvisorChatPanel.tsx");
const catalogChat = read("server/src/modules/rag/catalog-chat.service.ts");
const liveProducts = read("server/src/modules/rag/rag-live-products.ts");
const appRoutes = read("client/src/routes/AppRoutes.tsx");
const paths = read("client/src/routes/paths.ts");
const sources = { panel, catalogChat, liveProducts, appRoutes, paths };

const checks = [
  {
    name: "No unresolved merge markers",
    passed: Object.values(sources).every((source) => !/^<<<<<<<|^=======|^>>>>>>>/m.test(source)),
  },
  {
    name: "Assistant citations are propagated to the message",
    passed: /citedProducts:\s*reply\.citedProducts/.test(panel) && /message\.citedProducts/.test(panel),
  },
  {
    name: "Top-k is capped at three products",
    passed: /const recommendationLimit\s*=\s*3\b/.test(catalogChat) && /\.slice\(0,\s*recommendationLimit\)/.test(catalogChat),
  },
  {
    name: "Out-of-stock products are excluded from ranking",
    passed: /product\.totalStock\s*>\s*0/.test(catalogChat) && /loadLiveProducts\(rankedIds,\s*\{\s*inStock:\s*true/.test(catalogChat),
  },
  {
    name: "Result card accepts only a canonical product path",
    passed: /isSafeProductPath\(product\.path\)/.test(panel) && /to=\{product\.path\}/.test(panel)
      && /productDetail:\s*\(slug: string\)\s*=>\s*`\/products\/\$\{slug\}`/.test(paths),
  },
  {
    name: "Product detail route is registered",
    passed: /path="products\/:slug"/.test(appRoutes),
  },
  {
    name: "Cited links use the current catalog slug",
    passed: /listCatalogProducts\(\{ productIds \}\)/.test(liveProducts)
      && /const path = `\/products\/\$\{product\.slug\}`/.test(liveProducts),
  },
  {
    name: "Products without eligible live SKUs are excluded from citations",
    passed: /if\s*\(!liveVariants\.length\)\s*return\s*\[\]/.test(liveProducts),
  },
];

const failed = checks.filter((check) => !check.passed);
const result = {
  suite: "week11-khang-static-topk-ui",
  mode: "static source contract checks",
  passed: checks.length - failed.length,
  total: checks.length,
  checks,
};

console.log(JSON.stringify(result, null, 2));
if (failed.length) process.exitCode = 1;
