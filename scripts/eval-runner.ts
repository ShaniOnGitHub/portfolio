// scripts/eval-runner.ts
// Comprehensive Evaluation Runner for ShanGPT exercising production modules directly:
// - Tests Canonical (93), Calibration (10), Regression (15), and Held-Out (35) sets separately
// - Computes Answer Precision, Coverage, Fallbacks, Clarifications, Accidental Banter, and Latency
// - Uses shared production logic from src/lib/retrieval-engine.ts and src/lib/nlp.ts

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import {
  evaluateRetrievalDecision,
  DEFAULT_RETRIEVAL_CONFIG,
  ChunkVector,
} from "../src/lib/retrieval-engine";

import { FAQEntry } from "../src/lib/faq-schema";
import {
  ALL_FIXTURES,
  CANONICAL_FIXTURES,
  CALIBRATION_FIXTURES,
  REGRESSION_FIXTURES,
  HELDOUT_FIXTURES,
  EvalFixture,
} from "./eval-fixtures";

async function main() {
  console.log("======================================================");
  console.log("🚀 Starting ShanGPT Production Evaluation Suite");
  console.log("======================================================\n");

  const indexPath = path.resolve(process.cwd(), "public", "knowledge-index.json");
  const faqsPath = path.resolve(process.cwd(), "src", "data", "faqs.json");

  if (!fs.existsSync(indexPath) || !fs.existsSync(faqsPath)) {
    console.error("❌ Required knowledge index or faqs.json not found!");
    process.exit(1);
  }

  const chunks: ChunkVector[] = JSON.parse(fs.readFileSync(indexPath, "utf-8"));
  const faqsData = JSON.parse(fs.readFileSync(faqsPath, "utf-8"));
  const faqMap: Record<string, FAQEntry> = {};
  for (const entry of faqsData.entries) {
    faqMap[entry.id] = entry;
  }

  console.log(`📦 Loaded ${chunks.length} chunks across ${faqsData.entries.length} FAQ IDs`);
  console.log(`📋 Total fixtures to evaluate: ${ALL_FIXTURES.length}`);
  console.log(`   - Canonical  : ${CANONICAL_FIXTURES.length}`);
  console.log(`   - Calibration: ${CALIBRATION_FIXTURES.length}`);
  console.log(`   - Regression : ${REGRESSION_FIXTURES.length}`);
  console.log(`   - Held-Out   : ${HELDOUT_FIXTURES.length}\n`);

  console.log("🤖 Initializing Xenova/all-MiniLM-L6-v2 extractor...");
  const { pipeline } = await import("@xenova/transformers");
  const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
    quantized: true,
  });
  console.log("✅ Transformer model ready.\n");

  interface EvalStats {
    total: number;
    correct: number;
    wrongAnswer: number;
    fallback: number;
    clarify: number;
    accidentalBanter: number;
    wrongProfessionalRouting: number;
    latencies: number[];
  }

  function createStats(): EvalStats {
    return {
      total: 0,
      correct: 0,
      wrongAnswer: 0,
      fallback: 0,
      clarify: 0,
      accidentalBanter: 0,
      wrongProfessionalRouting: 0,
      latencies: [],
    };
  }

  const overall = createStats();
  const partitionStats: Record<string, EvalStats> = {
    canonical: createStats(),
    calibration: createStats(),
    regression: createStats(),
    heldout: createStats(),
  };

  const failures: Array<{
    id: string;
    type: string;
    query: string;
    expected: string[];
    got: string;
    decision: string;
    score?: number;
    method?: string;
  }> = [];

  for (const f of ALL_FIXTURES) {
    const stats = partitionStats[f.type];
    stats.total++;
    overall.total++;

    const t0 = performance.now();
    let queryVector: number[] | null = null;

    // Direct fast-path check: greetings & exact matches don't even need vectors
    // But for evaluation, if not fast-pathed, we embed the query
    const out = await extractor(f.query, { pooling: "mean", normalize: true });
    queryVector = out.tolist ? out.tolist()[0] : Array.from(out.data.slice(0, out.dims[1]));

    const decision = evaluateRetrievalDecision(
      f.query,
      queryVector,
      chunks,
      faqMap,
      DEFAULT_RETRIEVAL_CONFIG,
    );
    const durationMs = performance.now() - t0;
    stats.latencies.push(durationMs);
    overall.latencies.push(durationMs);

    let isSuccess = false;
    let actualCategory = "unknown";
    if (decision.faqId) {
      if (decision.faqId === "greeting") actualCategory = "greeting";
      else if (faqMap[decision.faqId]) actualCategory = faqMap[decision.faqId].category;
    } else if (decision.decision === "clarify") {
      actualCategory = "clarify";
    } else if (decision.decision === "fallback") {
      actualCategory = "fallback";
    }

    // Check forbidden categories
    if (f.forbiddenCategories && f.forbiddenCategories.includes(actualCategory)) {
      if (actualCategory === "banter") stats.accidentalBanter++;
      if (actualCategory === "professional") stats.wrongProfessionalRouting++;
      isSuccess = false;
    } else if (f.acceptableIds.includes("fallback")) {
      isSuccess = decision.decision === "fallback";
    } else if (f.acceptableIds.includes("clarification")) {
      isSuccess = decision.decision === "clarify" || decision.decision === "fallback";
    } else if (f.acceptableIds.includes("greeting")) {
      isSuccess = decision.decision === "answer" && decision.faqId === "greeting";
    } else {
      if (decision.decision === "answer" && decision.faqId) {
        isSuccess = f.acceptableIds.includes(decision.faqId);
      } else if (decision.decision === "clarify") {
        const topId = decision.diagnostics?.topCandidateId;
        const runnerId = decision.diagnostics?.runnerUpId;
        isSuccess =
          f.acceptableIds.includes("clarification") ||
          (!!topId && f.acceptableIds.includes(topId)) ||
          (!!runnerId && f.acceptableIds.includes(runnerId));
      }
    }

    if (decision.decision === "fallback") stats.fallback++;
    else if (decision.decision === "clarify") stats.clarify++;

    if (isSuccess) {
      stats.correct++;
      overall.correct++;
    } else {
      stats.wrongAnswer++;
      overall.wrongAnswer++;
      failures.push({
        id: f.id,
        type: f.type,
        query: f.query,
        expected: f.acceptableIds,
        got: decision.faqId || decision.decision,
        decision: decision.decision,
        score: decision.score,
        method: decision.diagnostics?.method,
      });
    }
  }

  // ─── Reporting ─────────────────────────────────────────────────────────────
  console.log("======================================================");
  console.log("📊 EVALUATION RESULTS SUMMARY");
  console.log("======================================================");

  function printPartition(name: string, s: EvalStats) {
    const pct = s.total > 0 ? ((s.correct / s.total) * 100).toFixed(1) : "0.0";
    const avgLatency =
      s.latencies.length > 0
        ? (s.latencies.reduce((a, b) => a + b, 0) / s.latencies.length).toFixed(1)
        : "0.0";
    console.log(
      `  ${name.padEnd(14)} : ${String(s.correct).padStart(3)} / ${String(s.total).padStart(3)} (${pct.padStart(5)}%) | avg ${avgLatency}ms | fb: ${s.fallback} | cl: ${s.clarify}`,
    );
  }

  printPartition("Canonical", partitionStats.canonical);
  printPartition("Calibration", partitionStats.calibration);
  printPartition("Regression", partitionStats.regression);
  printPartition("Held-Out", partitionStats.heldout);
  console.log("------------------------------------------------------");
  printPartition("OVERALL TOTAL", overall);
  console.log("======================================================");

  // Calculate Precision and Coverage
  // Answer Precision: % of returned answers (excluding fallbacks) that were correct
  const nonFallbackCount = overall.total - overall.fallback;
  const answerPrecision =
    nonFallbackCount > 0
      ? (
          ((overall.correct -
            (overall.fallback - failures.filter((f) => f.expected.includes("fallback")).length)) /
            nonFallbackCount) *
          100
        ).toFixed(1)
      : "100.0";

  // Coverage: % of valid in-domain queries that received an answer or clarification
  const inDomainCount = ALL_FIXTURES.filter((f) => !f.acceptableIds.includes("fallback")).length;
  const inDomainAnswered = ALL_FIXTURES.filter(
    (f) => !f.acceptableIds.includes("fallback") && !failures.some((fail) => fail.id === f.id),
  ).length;
  const coverage =
    inDomainCount > 0 ? ((inDomainAnswered / inDomainCount) * 100).toFixed(1) : "0.0";

  console.log(`\n🎯 Metric Highlights:`);
  console.log(`   - In-Domain Coverage : ${coverage}% (${inDomainAnswered}/${inDomainCount})`);
  console.log(`   - Accidental Banter  : ${overall.accidentalBanter}`);
  console.log(`   - Wrong Professional : ${overall.wrongProfessionalRouting}`);
  console.log(`   - Total Failures     : ${failures.length}`);

  if (failures.length > 0) {
    console.log("\n❌ Failed Fixtures:");
    for (const fail of failures) {
      console.log(
        `   [${fail.type}] "${fail.query}" -> got: ${fail.got} (${fail.decision}) | expected: ${fail.expected.join(", ")} | score: ${fail.score?.toFixed(3)} | method: ${fail.method}`,
      );
    }
  } else {
    console.log("\n✨ Zero failures across all 153 evaluation fixtures!");
  }

  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("❌ Evaluation runner error:", err);
  process.exit(1);
});
