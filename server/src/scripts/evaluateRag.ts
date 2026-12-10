import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { retrieve } from "../modules/rag/retrieval.js";

const questionSchema = z.strictObject({
  id: z.string().trim().min(1),
  question: z.string().trim().min(1).max(1000),
  intent: z.string().trim().min(1),
  expectedSlugs: z.array(z.string().trim().min(1)),
  expectedBehavior: z.string().trim().min(1),
});

let stage = "configuration";
try {
  const { values } = parseArgs({ options: { split: { type: "string", default: "tuning" } } });
  const split = z.enum(["tuning", "evaluation"]).parse(values.split);
  const source = await readFile(new URL(`../../../docs/rag/week10-${split}.jsonl`, import.meta.url), "utf8");
  const questions = source.trim().split(/\r?\n/).map((line) => questionSchema.parse(JSON.parse(line)));

  stage = "MongoDB connection";
  await mongoose.connect(env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10_000,
  });

  const topK = 5;
  const results = { positives: 0, hits1: 0, hits3: 0, hits5: 0, relevantInTop5: 0, allExpectedInTop3: 0,
    allExpectedInTop5: 0, negatives: 0, correctEmpty: 0, questionsWithVectorMatches: 0 };
  for (const item of questions) {
    stage = `retrieval ${item.id}`;
    const { candidates, vectorMatches } = await retrieve({ query: item.question, topK, filters: {} }, AbortSignal.timeout(30_000));
    const slugs = candidates.map((candidate) => candidate.slug);
    const top3 = slugs.slice(0, 3);
    const relevant = slugs.filter((slug) => item.expectedSlugs.includes(slug)).length;
    const allExpected = item.expectedSlugs.length === 0
      ? slugs.length === 0
      : item.expectedSlugs.every((slug) => slugs.includes(slug));

    if (vectorMatches) results.questionsWithVectorMatches++;
    if (item.expectedSlugs.length > 0) {
      results.positives++;
      if (slugs[0] && item.expectedSlugs.includes(slugs[0])) results.hits1++;
      if (top3.some((slug) => item.expectedSlugs.includes(slug))) results.hits3++;
      if (item.expectedSlugs.every((slug) => top3.includes(slug))) results.allExpectedInTop3++;
      if (relevant) results.hits5++;
      results.relevantInTop5 += relevant;
      if (allExpected) results.allExpectedInTop5++;
    } else {
      results.negatives++;
      if (allExpected) results.correctEmpty++;
    }
    console.log(JSON.stringify({ split, id: item.id, slugs, allExpected, relevant, vectorMatches }));
  }
  console.log(JSON.stringify({
    split, mode: env.RAG_MODE, topK, questions: questions.length,
    embeddingModel: env.RAG_MODE === "ollama" ? env.RAG_EMBED_MODEL : null,
    embeddingDimensions: env.RAG_MODE === "ollama" ? env.RAG_EMBED_DIMENSIONS : null,
    ...results,
    hitAt5: results.positives ? results.hits5 / results.positives : null,
    precisionAt5: results.positives ? results.relevantInTop5 / (topK * results.positives) : null,
  }));
} catch (error) {
  const reason = error instanceof Error ? error.constructor.name : "UnknownError";
  console.error(`Evaluation interrupted at ${stage} (${reason}). Check the dataset, MongoDB, Atlas index and Ollama model.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
