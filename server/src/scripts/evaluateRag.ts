import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { retrieve } from "../modules/rag/retrieval.js";

try {
  await mongoose.connect(env.MONGODB_URI, { autoIndex:false, autoCreate:false, serverSelectionTimeoutMS:10000 });
  const source = await readFile(new URL("../../../docs/rag/week10-evaluation.jsonl",import.meta.url),"utf8");
  let positives = 0, hits1 = 0, hits3 = 0, negatives = 0, correctEmpty = 0;
  for (const line of source.trim().split(/\r?\n/)) {
    const item = JSON.parse(line) as {id:string; question:string; expectedSlugs:string[]};
    const {candidates} = await retrieve({query:item.question,topK:3,filters:{}},AbortSignal.timeout(30000));
    const slugs = candidates.map(c => c.slug);
    if (item.expectedSlugs.length) {
      positives++;
      if (slugs[0] && item.expectedSlugs.includes(slugs[0])) hits1++;
      if (slugs.some(s => item.expectedSlugs.includes(s))) hits3++;
    } else {
      negatives++;
      if (!slugs.length) correctEmpty++;
    }
    console.log(JSON.stringify({id:item.id,slugs,allExpected:item.expectedSlugs.length ?
      item.expectedSlugs.every(s => slugs.includes(s)) : !slugs.length}));
  }
  console.log(JSON.stringify({mode:env.RAG_MODE, positives,hits1,hits3,negatives,correctEmpty}));
} catch {
  console.error("Evaluation interrupted. Check the configured MongoDB, index and model.");
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
