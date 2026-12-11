import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.url().default("http://localhost:5173"),
  TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(0),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must contain at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must contain at least 32 characters"),
  ADMIN_NAME: z.string().min(2).default("System Administrator"),
  ADMIN_EMAIL: z.email().default("admin@badminton.local"),
  ADMIN_PASSWORD: z.string().min(8).default("ChangeMe123!"),
  RAG_LLM_API_KEY: z.string().trim().transform((value) => value || undefined).optional(),
  RAG_MODE: z.enum(["catalog", "ollama"]).default("catalog"),
  RAG_OLLAMA_URL: z.url().default("http://127.0.0.1:11434"),
  RAG_EMBED_MODEL: z.string().min(1).default("bge-m3"),
  RAG_EMBED_DIMENSIONS: z.coerce.number().int().min(1).max(8192).default(1024),
  RAG_CHAT_MODEL: z.string().min(1).default("qwen2.5:7b"),
  RAG_CHAT_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  RAG_CHAT_TIMEOUT_MS: z.coerce.number().int().min(1).max(120_000).default(20_000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:", z.treeifyError(parsed.error));
  throw new Error("Invalid environment configuration");
}

export const env = parsed.data;

