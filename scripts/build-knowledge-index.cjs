// scripts/build-knowledge-index.cjs
// Builds normalized vector embeddings for all FAQ questions and aliases using Xenova/all-MiniLM-L6-v2

const fs = require("fs");
const path = require("path");

const FAQS_PATH = path.resolve(__dirname, "..", "src", "data", "faqs.json");
const OUT_PATH = path.resolve(__dirname, "..", "src", "data", "knowledge-index.json");
const PUBLIC_PATH = path.resolve(__dirname, "..", "public", "knowledge-index.json");

async function main() {
  const { pipeline } = await import("@xenova/transformers");

  if (!fs.existsSync(FAQS_PATH)) {
    console.error("❌ faqs.json not found! Run scripts/build-faqs-db.cjs first.");
    process.exit(1);
  }

  const faqDb = JSON.parse(fs.readFileSync(FAQS_PATH, "utf-8"));
  const entries = faqDb.entries;
  console.log(`📊 Loaded ${entries.length} FAQ entries from faqs.json`);

  // Prepare items to embed:
  // Each FAQ entry has 1 canonical question + N aliases.
  // We embed each separately with its parent faqId.
  const chunksToEmbed = [];

  for (const entry of entries) {
    // 1. Canonical question
    chunksToEmbed.push({
      faqId: entry.id,
      text: entry.question,
      type: "canonical",
      category: entry.category,
      question: entry.question,
      answer: entry.answers[0],
      answers: entry.answers,
      followUpIds: entry.followUpIds,
    });

    // 2. Each alias
    for (const alias of entry.aliases) {
      if (!alias || alias.trim().length === 0) continue;
      chunksToEmbed.push({
        faqId: entry.id,
        text: alias,
        type: "alias",
        category: entry.category,
        question: alias,
        answer: entry.answers[0],
        answers: entry.answers,
        followUpIds: entry.followUpIds,
      });
    }
  }

  console.log(`⚡ Total chunks to embed: ${chunksToEmbed.length} (questions + aliases)`);

  console.log("🤖 Loading Xenova/all-MiniLM-L6-v2...");
  const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
    quantized: true,
  });
  console.log("✅ Model ready\n");

  const BATCH_SIZE = 32;
  const vectors = [];

  for (let i = 0; i < chunksToEmbed.length; i += BATCH_SIZE) {
    const batch = chunksToEmbed.slice(i, i + BATCH_SIZE);
    const texts = batch.map((c) => c.text);
    const out = await extractor(texts, { pooling: "mean", normalize: true });
    const vecs = out.tolist
      ? out.tolist()
      : (() => {
          const dim = out.dims[1];
          return batch.map((_, j) => Array.from(out.data.slice(j * dim, (j + 1) * dim)));
        })();
    vectors.push(...vecs);
    process.stdout.write(
      `  Embedded ${Math.min(i + BATCH_SIZE, chunksToEmbed.length)}/${chunksToEmbed.length}\r`,
    );
  }
  console.log("\n✅ Done embedding all chunks.");

  // Build final chunks array
  const indexedChunks = chunksToEmbed.map((chunk, idx) => ({
    ...chunk,
    vector: vectors[idx],
  }));

  // Map of FAQ entries for fast metadata lookup
  const faqMap = {};
  for (const entry of entries) {
    faqMap[entry.id] = entry;
  }

  // Save full structured payload
  const payload = {
    version: "2.0.0",
    model: "Xenova/all-MiniLM-L6-v2",
    dimensions: vectors[0]?.length || 384,
    updatedAt: new Date().toISOString(),
    totalEntries: entries.length,
    totalChunks: indexedChunks.length,
    faqs: faqMap,
    chunks: indexedChunks,
  };

  // Write files
  for (const p of [path.dirname(OUT_PATH), path.dirname(PUBLIC_PATH)]) {
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  }

  // To support both array-based legacy inspection and full metadata:
  // We write the array directly to public/knowledge-index.json with extra fields on each object
  // and write payload to knowledge-index-full.json
  fs.writeFileSync(OUT_PATH, JSON.stringify(indexedChunks));
  fs.writeFileSync(PUBLIC_PATH, JSON.stringify(indexedChunks));

  const FULL_OUT_PATH = path.resolve(
    __dirname,
    "..",
    "src",
    "data",
    "knowledge-index-manifest.json",
  );
  const FULL_PUBLIC_PATH = path.resolve(__dirname, "..", "public", "knowledge-index-manifest.json");
  fs.writeFileSync(FULL_OUT_PATH, JSON.stringify(payload));
  fs.writeFileSync(FULL_PUBLIC_PATH, JSON.stringify(payload));

  console.log(`\n🎉 Index written!`);
  console.log(
    `   ${indexedChunks.length} vector chunks across ${entries.length} FAQ IDs | dim ${payload.dimensions}`,
  );
  console.log(`   → public/knowledge-index.json (compatible chunk array)`);
  console.log(`   → public/knowledge-index-manifest.json (full manifest with metadata)`);
}

main().catch((err) => {
  console.error("❌ Index build failed:", err);
  process.exit(1);
});
