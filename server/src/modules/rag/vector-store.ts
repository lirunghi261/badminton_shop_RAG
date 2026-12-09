import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { env } from "../../config/env.js";
import { buildRagDocument } from "./rag-document.js";
import { embed, vector } from "./model-provider.js";
import type { NormalizedCatalogProduct } from "../catalog/catalog.types.js";

const directory = fileURLToPath(new URL("../../../.rag/", import.meta.url));
const path = directory + "index.json";
const snapshot = z.object({
  version: z.literal(1), model: z.string(),
  entries: z.array(z.object({ productId: z.string(), contentVersion: z.string(), values: vector })),
});
export async function readIndex() {
  return snapshot.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function indexCatalog(products: NormalizedCatalogProduct[]) {
  const previous = await readIndex().catch(error => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  const old = new Map(previous?.model === env.RAG_EMBED_MODEL ? previous.entries.map(e => [e.productId, e]) : []);
  const entries = [];
  let embedded = 0;
  for (const product of products) {
    const { productId, contentVersion, content } = buildRagDocument(product);
    const cached = old.get(productId);
    if (cached?.contentVersion === contentVersion) entries.push(cached);
    else {
      const values = await embed(content, AbortSignal.timeout(120_000));
      entries.push({ productId, contentVersion, values });
      embedded++;
    }
  }
  if (new Set(entries.map(e => e.values.length)).size > 1) throw new Error("Embedding dimensions differ");
  await mkdir(directory, { recursive: true });
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, model: env.RAG_EMBED_MODEL, entries }));
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return { products: entries.length, embedded, reused: entries.length - embedded };
}

export function cosine(a: number[], b: number[]) {
  if (!a.length || a.length !== b.length) throw new Error("Embedding dimensions differ");
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    aa += a[i]! ** 2;
    bb += b[i]! ** 2;
  }
  return dot / Math.sqrt(aa * bb);
}
