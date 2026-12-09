import mongoose from "mongoose";
import { env } from "../config/env.js";
import { listCatalogProducts } from "../modules/catalog/catalog.service.js";
import { indexCatalog } from "../modules/rag/vector-store.js";

try {
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  console.log(await indexCatalog(await listCatalogProducts()));
} catch {
  console.error("Indexing failed. Check MongoDB, Ollama embedding model and server/.rag access.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
