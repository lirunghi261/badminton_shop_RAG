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

try {
  const { values } = parseArgs({ options: { split: { type: "string", default: "tuning" } } });
  const split = z.enum(["tuning", "evaluation"]).parse(values.split);
  const source = await readFile(new URL(`../../../docs/rag/week10-${split}.jsonl`, import.meta.url), "utf8");
  const questions = source.trim().split(/\r?\n/).map((line) => questionSchema.parse(JSON.parse(line)));

  await mongoose.connect(env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10_000,
  });

  const results = { positives: 0, hits1: 0, hits3: 0, allExpectedInTop3: 0, negatives: 0, correctEmpty: 0 };
  for (const item of questions) {
    const { candidates } = await retrieve({ query: item.question, topK: 3, filters: {} }, AbortSignal.timeout(30_000));
    const slugs = candidates.map((candidate) => candidate.slug);
    const allExpected = item.expectedSlugs.length === 0
      ? slugs.length === 0
      : item.expectedSlugs.every((slug) => slugs.includes(slug));

    if (item.expectedSlugs.length > 0) {
      results.positives++;
      if (slugs[0] && item.expectedSlugs.includes(slugs[0])) results.hits1++;
      if (slugs.some((slug) => item.expectedSlugs.includes(slug))) results.hits3++;
      if (allExpected) results.allExpectedInTop3++;
    } else {
      results.negatives++;
      if (allExpected) results.correctEmpty++;
    }
    console.log(JSON.stringify({ split, id: item.id, slugs, allExpected }));
  }
  console.log(JSON.stringify({ split, mode: env.RAG_MODE, questions: questions.length, ...results }));
} catch {
  console.error("Evaluation interrupted. Use --split tuning or --split evaluation, and check the dataset, MongoDB, index and model.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
