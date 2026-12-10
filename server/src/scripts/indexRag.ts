import mongoose from "mongoose";
import { env } from "../config/env.js";
import { listCatalogProducts } from "../modules/catalog/catalog.service.js";
import { indexCatalog } from "../modules/rag/vector-store.js";

try {
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  console.log(await indexCatalog(await listCatalogProducts()));
} catch (error) {
  const reason = error instanceof Error ? error.constructor.name : "UnknownError";
  console.error(`Atlas indexing failed (${reason}). Check MongoDB access, the Atlas index configuration and the Ollama embedding model.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
