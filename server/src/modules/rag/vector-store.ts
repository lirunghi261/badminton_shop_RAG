import { setTimeout as delay } from "node:timers/promises";
import mongoose, { mongo } from "mongoose";
import { env } from "../../config/env.js";
import { buildRagDocument, type RagDocument } from "./rag-document.js";
import { embed, vector } from "./model-provider.js";
import type { NormalizedCatalogProduct } from "../catalog/catalog.types.js";

const collectionName = "rag_documents";
const indexName = "rag_product_vectors";
const filterFields = ["productId", "status", "schemaVersion", "embeddingModel"];
const indexDefinition = {
  fields: [
    { type: "vector", path: "embedding", numDimensions: env.RAG_EMBED_DIMENSIONS, similarity: "cosine" },
    ...filterFields.map((path) => ({ type: "filter", path })),
  ],
};

type VectorDocument = RagDocument & { _id: string; embedding?: number[] };
interface VectorMatch {
  productId: string;
  contentVersion: string;
  score: number;
}

interface SearchIndex extends mongo.Document {
  status?: string;
  queryable?: boolean;
}

function collection() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB is not connected");
  return db.collection<VectorDocument>(collectionName);
}

function checkDimensions(embedding: number[]) {
  if (embedding.length !== env.RAG_EMBED_DIMENSIONS) {
    throw new Error(`Expected ${env.RAG_EMBED_DIMENSIONS} embedding dimensions, received ${embedding.length}`);
  }
  return embedding;
}

function checkIndexDefinition(index: mongo.Document) {
  const fields = index.latestDefinition?.fields as mongo.Document[] | undefined;
  if (index.type !== "vectorSearch" || !fields?.some((field) => field.type === "vector"
      && field.path === "embedding" && field.numDimensions === env.RAG_EMBED_DIMENSIONS
      && field.similarity === "cosine") || !filterFields.every((path) => fields.some((field) =>
    field.type === "filter" && field.path === path))) {
    throw new Error(`Atlas index ${indexName} does not match the configured embedding dimensions and filters`);
  }
}

async function readIndexStatus(documents: ReturnType<typeof collection>): Promise<SearchIndex | null> {
  try {
    return await documents.listSearchIndexes(indexName).next();
  } catch (error) {
    if (error instanceof mongo.MongoServerError && error.code === 26) return null;
    throw error;
  }
}

async function waitForIndex(documents: ReturnType<typeof collection>) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const index = await readIndexStatus(documents);
    if (index?.status === "FAILED") throw new Error(`Atlas index ${indexName} failed to build`);
    if (index?.queryable && index.status === "READY") {
      checkIndexDefinition(index);
      return;
    }
    await delay(2_000);
  }
  throw new Error(`Atlas index ${indexName} is still building`);
}

export async function indexCatalog(products: NormalizedCatalogProduct[], createEmbedding = embed) {
  const documents = collection();
  const active = products.map(buildRagDocument);
  const activeIds = new Set(active.map(({ documentId }) => documentId));
  if (activeIds.size !== active.length) throw new Error("Duplicate product IDs in the catalog snapshot");

  const previous = await documents.find({}).toArray();
  const existingIndex = await readIndexStatus(documents);
  if (existingIndex) checkIndexDefinition(existingIndex);
  if (!existingIndex && !active.length) throw new Error("Cannot create a vector index from an empty catalog");

  const existingById = new Map(previous.map((document) => [document.documentId, document]));
  const operations: mongo.AnyBulkWriteOperation<VectorDocument>[] = [];
  let embedded = 0;
  for (const document of active) {
    const cached = existingById.get(document.documentId);
    const reusable = cached?.status === "active" && cached.contentVersion === document.contentVersion && cached.embeddingModel === env.RAG_EMBED_MODEL
      && cached.embeddingDimensions === env.RAG_EMBED_DIMENSIONS && cached.embedding?.length === env.RAG_EMBED_DIMENSIONS
      && cached.indexedAt && vector.safeParse(cached.embedding).success;
    if (reusable && cached.slug === document.slug) continue;

    const embedding = reusable ? cached.embedding! : checkDimensions(await createEmbedding(document.content, AbortSignal.timeout(120_000)));
    if (!reusable) embedded++;
    operations.push({ replaceOne: {
      filter: cached
        ? { _id: document.documentId, status: cached.status, contentVersion: cached.contentVersion, slug: cached.slug, indexedAt: cached.indexedAt }
        : { _id: document.documentId, indexedAt: { $exists: false } },
      upsert: true,
      replacement: {
        ...document, embedding,
        embeddingModel: env.RAG_EMBED_MODEL, embeddingDimensions: env.RAG_EMBED_DIMENSIONS,
        indexedAt: reusable ? cached.indexedAt : new Date().toISOString(),
      },
    } });
  }

  // Prepare all embeddings before writing. Restrict deactivation to documents from the previous snapshot.
  const retired = previous.filter(({ documentId, status }) => status === "active" && !activeIds.has(documentId));
  for (const document of retired) {
    operations.push({ updateOne: {
      filter: { _id: document._id, status: "active", contentVersion: document.contentVersion, indexedAt: document.indexedAt },
      update: {
        $set: { status: "inactive", embeddingModel: null, embeddingDimensions: null, indexedAt: null },
        $unset: { embedding: "" },
      },
    } });
  }
  if (operations.length) await documents.bulkWrite(operations);

  if (!existingIndex) {
    const index = await readIndexStatus(documents);
    if (!index) await documents.createSearchIndex({ name: indexName, type: "vectorSearch", definition: indexDefinition });
  }
  await waitForIndex(documents);
  return { index: indexName, products: active.length, embedded, reused: active.length - embedded, deactivated: retired.length };
}

export async function searchCatalogVectors(query: string, productIds: string[], limit: number, signal: AbortSignal) {
  if (!productIds.length) return [];
  const documents = collection();
  const index = await readIndexStatus(documents);
  signal.throwIfAborted();
  if (!index?.queryable || index.status !== "READY") throw new Error(`Atlas index ${indexName} is not ready`);
  checkIndexDefinition(index);

  const queryVector = checkDimensions(await embed(query, signal));
  return documents.aggregate<VectorMatch>([
    { $vectorSearch: {
      index: indexName, path: "embedding", exact: true, limit, queryVector,
      filter: { productId: { $in: productIds }, status: "active", schemaVersion: 1, embeddingModel: env.RAG_EMBED_MODEL },
    } },
    { $project: { _id: 0, productId: 1, contentVersion: 1, score: { $meta: "vectorSearchScore" } } },
  ], { signal }).toArray();
}
