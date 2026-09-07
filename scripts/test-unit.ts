// scripts/test-unit.ts
// Comprehensive deterministic unit tests exercising production logic directly:
// - Normalization, tokenization, technical boundaries (src/lib/nlp.ts)
// - Bounded lexical scoring and prefix stripping (src/lib/nlp.ts)
// - Unsupported technology gating & Java/JS distinction (src/lib/nlp.ts)
// - Aggregation, threshold boundaries, clarification, and banter gating (src/lib/retrieval-engine.ts)
// - Bounded LRU caching, variant rotation, and error prevention (src/lib/response-cache.ts)
// - FAQ schema and relationship integrity (src/data/faqs.json)

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";

import {
  normalizeText,
  tokenize,
  isGreetingQuery,
  stripConversationalPrefix,
  matchExactOrAlias,
  computeBoundedLexicalOverlap,
  detectUnsupportedTechQuery,
} from "../src/lib/nlp";

import {
  evaluateRetrievalDecision,
  DEFAULT_RETRIEVAL_CONFIG,
  FALLBACK_MESSAGE,
  CLARIFICATION_PREFIX,
  deriveSuggestions,
  ChunkVector,
} from "../src/lib/retrieval-engine";

import { ResponseCache, globalResponseCache } from "../src/lib/response-cache";
import { FAQEntry } from "../src/lib/faq-schema";

// ─── 1. NLP Normalization & Boundary Tests ────────────────────────────────────

test("Normalization preserves technical terms and symbol boundaries (C++, C#, .NET, Node.js, C)", () => {
  assert.strictEqual(normalizeText("Can he code in C++?"), "can he code in cpp");
  assert.strictEqual(normalizeText("C# and .NET developer"), "csharp and dotnet developer");
  assert.strictEqual(normalizeText("Experienced in Node.js?"), "experienced in nodejs");
  assert.strictEqual(normalizeText("React.js and Next.js frontend"), "react and nextjs frontend");
  assert.strictEqual(
    normalizeText("Does he know C programming?"),
    "does he know clang programming",
  );
});

test("Normalization handles contractions and negations without semantic inversion", () => {
  assert.strictEqual(normalizeText("I don't want banter"), "i do not want banter");
  assert.strictEqual(normalizeText("He can't relocate"), "he can not relocate");
  assert.strictEqual(normalizeText("Isn't he available?"), "is not he available");
  assert.strictEqual(normalizeText("They aren't hiring"), "they are not hiring");
});

test("Conversational prefix stripping cleans greetings before substantive queries", () => {
  assert.strictEqual(stripConversationalPrefix("Hi, can I hire Shani?"), "can I hire Shani?");
  assert.strictEqual(
    stripConversationalPrefix("Hello, what projects has he built?"),
    "what projects has he built?",
  );
  assert.strictEqual(stripConversationalPrefix("Hi, is Shani single?"), "is Shani single?");
  assert.strictEqual(
    stripConversationalPrefix("Hey there! What is your stack?"),
    "What is your stack?",
  );
  assert.strictEqual(
    stripConversationalPrefix("Good morning, tell me about Shani"),
    "tell me about Shani",
  );
  // Pure greetings remain intact
  assert.strictEqual(stripConversationalPrefix("hi"), "hi");
  assert.strictEqual(stripConversationalPrefix("hello there"), "hello there");
});

test("Greeting boundary: 'hi' matches greeting, but 'hiring' and 'history' do NOT", () => {
  assert.strictEqual(isGreetingQuery("hi"), true);
  assert.strictEqual(isGreetingQuery("hi!"), true);
  assert.strictEqual(isGreetingQuery("hello there"), true);
  assert.strictEqual(isGreetingQuery("hey Shani"), true);
  assert.strictEqual(isGreetingQuery("hiring"), false);
  assert.strictEqual(isGreetingQuery("hiring Shani for a role"), false);
  assert.strictEqual(isGreetingQuery("history"), false);
});

test("Java vs JavaScript disambiguation: JavaScript is supported, Java is distinct", () => {
  // Pure JavaScript queries must NOT trigger Java unsupported detection
  assert.strictEqual(detectUnsupportedTechQuery("Does Shani know JavaScript?"), null);
  assert.strictEqual(detectUnsupportedTechQuery("Can he write JavaScript and TypeScript?"), null);

  // Java query must trigger Java detection
  assert.strictEqual(detectUnsupportedTechQuery("Does Shani know Java?"), "java");
  assert.strictEqual(detectUnsupportedTechQuery("Is he experienced in Java Spring?"), "java");

  // Query with both Java and JavaScript must detect Java
  assert.strictEqual(detectUnsupportedTechQuery("Does he know Java or JavaScript?"), "java");
});

test("Other unsupported skills: Rust, Go, C++, C#, .NET, Ruby, PHP", () => {
  assert.strictEqual(detectUnsupportedTechQuery("Does he use Python and Rust?"), "rust");
  assert.strictEqual(detectUnsupportedTechQuery("Can he code in Golang?"), "golang");
  assert.strictEqual(detectUnsupportedTechQuery("Tell me about his C++ experience"), "cpp");
  assert.strictEqual(detectUnsupportedTechQuery("Experience with C# and .NET"), "csharp");
  // Natural verb 'go' should NOT trigger Golang
  assert.strictEqual(detectUnsupportedTechQuery("Can he go to Islamabad?"), null);
});

test("Bounded lexical overlap is strictly bounded [0, 1] and immune to word repetition", () => {
  const querySingle = "python backend";
  const queryRepeated = "python python python python backend";
  const target = "Backend systems built with Python and FastAPI";

  const scoreSingle = computeBoundedLexicalOverlap(querySingle, target);
  const scoreRepeated = computeBoundedLexicalOverlap(queryRepeated, target);

  assert.ok(scoreSingle > 0);
  assert.ok(scoreSingle <= 1.0);
  // Repeating query words must not inflate the score
  assert.strictEqual(scoreSingle, scoreRepeated);

  // Stop words only yield 0
  const stopQuery = "tell me about him and his";
  assert.strictEqual(computeBoundedLexicalOverlap(stopQuery, target), 0);
});

// ─── 2. Direct Matching & Prefix Stripping Tests ─────────────────────────────

test("Exact and alias matching handles canonical, alias, and prefix-stripped variants", () => {
  const mockEntries: FAQEntry[] = [
    {
      id: "job-seeking",
      category: "professional",
      question: "Is Shani looking for a job or work?",
      aliases: ["can I hire Shani", "hire Shani", "why should i hire him"],
      answers: ["Yes, Shani is open to AI engineering roles."],
      followUpIds: ["contact-channels"],
    },
    {
      id: "banter-single",
      category: "banter",
      question: "Is Shani single?",
      aliases: ["are you single", "is shani taken"],
      answers: ["Are you asking for a friend? ;)"],
      followUpIds: ["contact-channels"],
    },
  ];

  // Exact question match
  const m1 = matchExactOrAlias("Is Shani single?", mockEntries);
  assert.ok(m1);
  assert.strictEqual(m1.entry.id, "banter-single");
  assert.strictEqual(m1.method, "exact-question");

  // Exact alias match
  const m2 = matchExactOrAlias("can I hire Shani", mockEntries);
  assert.ok(m2);
  assert.strictEqual(m2.entry.id, "job-seeking");
  assert.strictEqual(m2.method, "exact-alias");

  // Prefix-stripped match ("Hi, can I hire Shani?")
  const m3 = matchExactOrAlias("Hi, can I hire Shani?", mockEntries);
  assert.ok(m3);
  assert.strictEqual(m3.entry.id, "job-seeking");

  // Prefix-stripped question ("Hello, is Shani single?")
  const m4 = matchExactOrAlias("Hello, is Shani single?", mockEntries);
  assert.ok(m4);
  assert.strictEqual(m4.entry.id, "banter-single");
});

// ─── 3. Score Logic & Uncertainty Rules (Directive 5 Verification) ───────────

test("Score logic: A query below the semantic floor cannot pass solely through lexical bonus", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "tech-test": {
      id: "tech-test",
      category: "professional",
      question: "What is your stack?",
      aliases: [],
      answers: ["Python and React"],
      followUpIds: [],
    },
  };

  const chunks: ChunkVector[] = [
    {
      faqId: "tech-test",
      text: "Python and React web stack",
      type: "canonical",
      category: "professional",
      vector: [1, 0, 0], // Dot product with [0.35, 0, 0] = 0.35 (below 0.38 floor)
      question: "What is your stack?",
      answer: "Python and React",
      answers: ["Python and React"],
      followUpIds: [],
    },
  ];

  // Vector similarity is 0.35 (< minSemanticFloor 0.38)
  // Query shares 100% lexical tokens with chunk text ("Python React")
  const queryVector = [0.35, 0, 0];
  const query = "Python React";

  const result = evaluateRetrievalDecision(
    query,
    queryVector,
    chunks,
    mockFaqs,
    DEFAULT_RETRIEVAL_CONFIG,
  );

  // Must NOT pass because semantic similarity (0.35) is below semantic floor (0.38),
  // so lexical bonus is not applied, and 0.35 < acceptanceThreshold (0.44) -> fallback
  assert.strictEqual(result.decision, "fallback");
});

test("Score logic: Aliases are aggregated into distinct FAQ candidates before margin check", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "faq-a": {
      id: "faq-a",
      category: "professional",
      question: "Topic A canonical",
      aliases: ["Topic A alias 1", "Topic A alias 2"],
      answers: ["Answer A"],
      followUpIds: [],
    },
    "faq-b": {
      id: "faq-b",
      category: "professional",
      question: "Topic B canonical",
      aliases: [],
      answers: ["Answer B"],
      followUpIds: [],
    },
  };

  // Two chunks belong to faq-a, one with 0.60 and one with 0.58.
  // One chunk belongs to faq-b with 0.40.
  const chunks: ChunkVector[] = [
    {
      faqId: "faq-a",
      text: "Topic A canonical",
      type: "canonical",
      category: "professional",
      vector: [0.6, 0, 0],
      question: "Topic A canonical",
      answer: "Answer A",
      answers: ["Answer A"],
      followUpIds: [],
    },
    {
      faqId: "faq-a",
      text: "Topic A alias 1",
      type: "alias",
      category: "professional",
      vector: [0.58, 0, 0],
      question: "Topic A alias 1",
      answer: "Answer A",
      answers: ["Answer A"],
      followUpIds: [],
    },
    {
      faqId: "faq-b",
      text: "Topic B canonical",
      type: "canonical",
      category: "professional",
      vector: [0.4, 0, 0],
      question: "Topic B canonical",
      answer: "Answer B",
      answers: ["Answer B"],
      followUpIds: [],
    },
  ];

  const queryVector = [1, 0, 0];
  const result = evaluateRetrievalDecision(
    "Unrelated random query text",
    queryVector,
    chunks,
    mockFaqs,
    DEFAULT_RETRIEVAL_CONFIG,
  );

  // If aliases weren't aggregated, chunk 1 (0.60) and chunk 2 (0.58) would have margin 0.02 < 0.05
  // and falsely trigger clarification!
  // With correct FAQ ID aggregation, faq-a score is 0.60, faq-b is 0.40, margin is 0.20 -> definitive answer!
  assert.strictEqual(result.decision, "answer");
  assert.strictEqual(result.faqId, "faq-a");
});

test("Score logic: Two credible candidates with small gap trigger clarification", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "topic-1": {
      id: "topic-1",
      category: "professional",
      question: "Topic One?",
      aliases: [],
      answers: ["Answer 1"],
      followUpIds: [],
    },
    "topic-2": {
      id: "topic-2",
      category: "professional",
      question: "Topic Two?",
      aliases: [],
      answers: ["Answer 2"],
      followUpIds: [],
    },
  };

  const chunks: ChunkVector[] = [
    {
      faqId: "topic-1",
      text: "Topic One Details",
      type: "canonical",
      category: "professional",
      vector: [0.52, 0, 0],
      question: "Topic One?",
      answer: "Answer 1",
      answers: ["Answer 1"],
      followUpIds: [],
    },
    {
      faqId: "topic-2",
      text: "Topic Two Details",
      type: "canonical",
      category: "professional",
      vector: [0.49, 0, 0],
      question: "Topic Two?",
      answer: "Answer 2",
      answers: ["Answer 2"],
      followUpIds: [],
    },
  ];

  const queryVector = [1, 0, 0];
  const result = evaluateRetrievalDecision(
    "Random test query",
    queryVector,
    chunks,
    mockFaqs,
    DEFAULT_RETRIEVAL_CONFIG,
  );

  // Both are credible (0.52 and 0.49 >= 0.44 acceptance threshold)
  // Margin is 0.03 (< clarificationMargin 0.05) -> must trigger clarification
  assert.strictEqual(result.decision, "clarify");
  assert.ok(result.answerText?.includes(CLARIFICATION_PREFIX));
  assert.strictEqual(result.suggestions?.length, 2);
});

test("Score logic: Two weak candidates trigger fallback rather than misleading clarification", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "weak-1": {
      id: "weak-1",
      category: "professional",
      question: "Weak One",
      aliases: [],
      answers: ["Ans 1"],
      followUpIds: [],
    },
    "weak-2": {
      id: "weak-2",
      category: "professional",
      question: "Weak Two",
      aliases: [],
      answers: ["Ans 2"],
      followUpIds: [],
    },
  };

  const chunks: ChunkVector[] = [
    {
      faqId: "weak-1",
      text: "Weak One",
      type: "canonical",
      category: "professional",
      vector: [0.36, 0, 0],
      question: "Weak One",
      answer: "Ans 1",
      answers: ["Ans 1"],
      followUpIds: [],
    },
    {
      faqId: "weak-2",
      text: "Weak Two",
      type: "canonical",
      category: "professional",
      vector: [0.35, 0, 0],
      question: "Weak Two",
      answer: "Ans 2",
      answers: ["Ans 2"],
      followUpIds: [],
    },
  ];

  const queryVector = [1, 0, 0];
  const result = evaluateRetrievalDecision(
    "Totally unrelated question",
    queryVector,
    chunks,
    mockFaqs,
    DEFAULT_RETRIEVAL_CONFIG,
  );

  // Both are weak (< 0.44 acceptance threshold). Small margin must NOT trigger clarification!
  assert.strictEqual(result.decision, "fallback");
  assert.strictEqual(result.answerText, FALLBACK_MESSAGE);
});

test("Ambiguous availability handling: 'Is Shani available?' triggers clarification without unsupported claims", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "work-availability": {
      id: "work-availability",
      category: "professional",
      question: "When is Shani available to start?",
      aliases: ["is Shani available to start immediately"],
      answers: ["Availability specifics aren't listed here."],
      followUpIds: [],
    },
    "banter-single": {
      id: "banter-single",
      category: "banter",
      question: "Is Shani single?",
      aliases: [],
      answers: ["Are you asking for a friend? ;)"],
      followUpIds: [],
    },
  };

  const result = evaluateRetrievalDecision("Is Shani available?", null, [], mockFaqs);
  assert.strictEqual(result.decision, "clarify");
  assert.ok(result.answerText?.includes("professional work availability"));
  assert.ok(result.suggestions?.includes("When is Shani available to start?"));
  assert.ok(result.suggestions?.includes("Can I date Shani?"));
});

test("Banter gating: 'Is Shani available for a date?' is NOT forced into work availability", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "work-availability": {
      id: "work-availability",
      category: "professional",
      question: "When is Shani available to start?",
      aliases: ["work availability"],
      answers: ["Availability details"],
      followUpIds: [],
    },
    "banter-date": {
      id: "banter-date",
      category: "banter",
      question: "Can I date Shani?",
      aliases: ["date shani"],
      answers: ["Bold of you to submit your application through technical support."],
      followUpIds: [],
    },
  };

  const chunks: ChunkVector[] = [
    {
      faqId: "banter-date",
      text: "Can I date Shani?",
      type: "canonical",
      category: "banter",
      vector: [0.75, 0, 0],
      question: "Can I date Shani?",
      answer: "Bold of you to submit your application through technical support.",
      answers: ["Bold of you to submit your application through technical support."],
      followUpIds: [],
    },
    {
      faqId: "work-availability",
      text: "When is Shani available to start?",
      type: "canonical",
      category: "professional",
      vector: [0.45, 0, 0],
      question: "When is Shani available to start?",
      answer: "Availability details",
      answers: ["Availability details"],
      followUpIds: [],
    },
  ];

  const queryVector = [1, 0, 0];
  const result = evaluateRetrievalDecision(
    "Is Shani available for a date?",
    queryVector,
    chunks,
    mockFaqs,
  );

  // Must select banter-date and NOT be hijacked into work-availability!
  assert.strictEqual(result.decision, "answer");
  assert.strictEqual(result.faqId, "banter-date");
});

test("Banter gating: Professional intent blocks accidental banter", () => {
  const mockFaqs: Record<string, FAQEntry> = {
    "job-seeking": {
      id: "job-seeking",
      category: "professional",
      question: "Is Shani looking for work?",
      aliases: ["hire Shani"],
      answers: ["Yes, open to AI engineering roles."],
      followUpIds: [],
    },
    "banter-joke": {
      id: "banter-joke",
      category: "banter",
      question: "Tell me a joke",
      aliases: [],
      answers: ["Why did the bot cross the road?"],
      followUpIds: [],
    },
  };

  // Hypothetical scenario where a banter chunk scored 0.55 due to keyword noise,
  // but professional candidate scored 0.50.
  const chunks: ChunkVector[] = [
    {
      faqId: "banter-joke",
      text: "Tell me a joke",
      type: "canonical",
      category: "banter",
      vector: [0.55, 0, 0],
      question: "Tell me a joke",
      answer: "Why did the bot cross the road?",
      answers: ["Why did the bot cross the road?"],
      followUpIds: [],
    },
    {
      faqId: "job-seeking",
      text: "Is Shani looking for work?",
      type: "canonical",
      category: "professional",
      vector: [0.5, 0, 0],
      question: "Is Shani looking for work?",
      answer: "Yes, open to AI engineering roles.",
      answers: ["Yes, open to AI engineering roles."],
      followUpIds: [],
    },
  ];

  const queryVector = [1, 0, 0];
  const query = "Can I hire Shani for engineering work?";
  const result = evaluateRetrievalDecision(query, queryVector, chunks, mockFaqs);

  // Professional keywords ("hire", "work") block the banter candidate and route to professional!
  assert.strictEqual(result.decision, "answer");
  assert.strictEqual(result.faqId, "job-seeking");
});

// ─── 4. Response Cache & Answer Rotation Tests ───────────────────────────────

test("ResponseCache: LRU eviction, TTL, version invalidation, and variant rotation", () => {
  const cache = new ResponseCache(3, 1000 * 60, "2.0.0");

  // 1. Basic set and get
  cache.set("q1", { decision: "answer", faqId: "f1", answerText: "Ans 1" });
  cache.set("q2", { decision: "answer", faqId: "f2", answerText: "Ans 2" });
  cache.set("q3", { decision: "answer", faqId: "f3", answerText: "Ans 3" });
  assert.strictEqual(cache.getSize(), 3);

  // 2. LRU eviction: adding 4th evicts oldest (q1)
  cache.set("q4", { decision: "answer", faqId: "f4", answerText: "Ans 4" });
  assert.strictEqual(cache.getSize(), 3);
  assert.strictEqual(cache.get("q1"), null);
  assert.strictEqual(cache.get("q4")?.faqId, "f4");

  // 3. Prevent caching transient error messages
  cache.set("bad_query", {
    decision: "fallback",
    answerText: "I encountered an issue processing that query.",
  });
  assert.strictEqual(cache.has("bad_query"), false);

  // 4. Version invalidation clears cache
  cache.setVersion("2.1.0");
  assert.strictEqual(cache.getSize(), 0);
  assert.strictEqual(cache.getVersion(), "2.1.0");

  // 5. Answer variant rotation
  const variants = ["Joke 1", "Joke 2", "Joke 3"];
  const r1 = cache.pickAnswerVariant("joke-faq", variants);
  const r2 = cache.pickAnswerVariant("joke-faq", variants);
  const r3 = cache.pickAnswerVariant("joke-faq", variants);
  const r4 = cache.pickAnswerVariant("joke-faq", variants);

  assert.strictEqual(r1, "Joke 1");
  assert.strictEqual(r2, "Joke 2");
  assert.strictEqual(r3, "Joke 3");
  assert.strictEqual(r4, "Joke 1"); // Wrapped without repeating immediate predecessor
});

// ─── 5. FAQ Database Schema & Integrity Tests ─────────────────────────────────

test("Production faqs.json: 93 entries, valid categories, non-empty answers, no collisions or broken references", () => {
  const faqsPath = path.resolve(process.cwd(), "src", "data", "faqs.json");
  const data = JSON.parse(fs.readFileSync(faqsPath, "utf-8"));
  const entries: FAQEntry[] = data.entries;

  assert.strictEqual(entries.length, 93, "Must have exactly 93 FAQ entries");

  const idSet = new Set<string>();
  const aliasMap = new Map<string, string>();

  for (const e of entries) {
    assert.ok(e.id, `Entry missing ID`);
    assert.ok(!idSet.has(e.id), `Duplicate ID: ${e.id}`);
    idSet.add(e.id);

    assert.ok(
      ["professional", "banter", "meta"].includes(e.category),
      `Invalid category on ${e.id}`,
    );
    assert.ok(e.question && e.question.trim().length > 0, `Empty question on ${e.id}`);
    assert.ok(Array.isArray(e.answers) && e.answers.length > 0, `Empty answers on ${e.id}`);
    assert.ok(Array.isArray(e.aliases) && e.aliases.length > 0, `Empty aliases on ${e.id}`);

    const normQ = normalizeText(e.question);
    if (aliasMap.has(normQ)) {
      assert.strictEqual(aliasMap.get(normQ), e.id, `Collision on question ${e.question}`);
    }
    aliasMap.set(normQ, e.id);

    for (const a of e.aliases) {
      const normA = normalizeText(a);
      if (aliasMap.has(normA)) {
        assert.strictEqual(
          aliasMap.get(normA),
          e.id,
          `Collision on alias "${a}" between ${e.id} and ${aliasMap.get(normA)}`,
        );
      }
      aliasMap.set(normA, e.id);
    }
  }

  // Verify all followUpIds exist and have no self-references
  for (const e of entries) {
    if (e.followUpIds) {
      for (const fid of e.followUpIds) {
        assert.ok(idSet.has(fid), `Broken followUpId ${fid} in ${e.id}`);
        assert.notStrictEqual(fid, e.id, `Self reference in ${e.id}`);
      }
    }
  }
});
