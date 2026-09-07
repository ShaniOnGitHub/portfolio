// src/lib/nlp.ts
// Shared text normalization, tokenization, and lexical matching utilities

// Meaningful negation words that alter intent
const NEGATIONS = new Set(["not", "never", "no", "without", "neither", "nor"]);

// Generic stop words to exclude from keyword overlap bonuses
export const STOP_WORDS = new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "did",
  "do",
  "does",
  "doing",
  "don",
  "down",
  "during",
  "each",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "me",
  "more",
  "most",
  "my",
  "myself",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "our",
  "ours",
  "ourselves",
  "out",
  "over",
  "own",
  "s",
  "same",
  "she",
  "should",
  "so",
  "some",
  "such",
  "t",
  "than",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "to",
  "too",
  "under",
  "until",
  "up",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "shani",
  "roshaan",
  "tell",
  "guy",
  "whats",
  "what's",
  "he's",
]);

// Exact greetings token set
export const GREETINGS = new Set([
  "hi",
  "hello",
  "hey",
  "hi there",
  "hello there",
  "hey there",
  "yo",
  "greetings",
  "good morning",
  "good afternoon",
  "good evening",
  "sup",
  "wassup",
  "salam",
  "assalam o alaikum",
  "aaoa",
  "hola",
]);

// Leading conversational greeting prefix regex (including composite greetings like "hey there", "hi there")
const GREETING_PREFIX_REGEX =
  /^(?:(?:hi|hello|hey)(?:\s+there)?|good\s+(?:morning|afternoon|evening)|sup|wassup|yo|salam|assalam\s+o\s+alaikum|hola)(?:[,!\s]+|$)/i;

/**
 * Strips conversational greeting prefixes when followed by substantive query words.
 * E.g. "Hi, can I hire Shani?" -> "can I hire Shani?"
 * E.g. "Hello, what projects has he built?" -> "what projects has he built?"
 * E.g. "Hi, is Shani single?" -> "is Shani single?"
 */
export function stripConversationalPrefix(text: string): string {
  if (!text) return "";
  const trimmed = text.trim();
  const match = trimmed.match(GREETING_PREFIX_REGEX);
  if (match) {
    const remainder = trimmed.slice(match[0].length).trim();
    if (remainder.length > 0) {
      return remainder;
    }
  }
  return trimmed;
}

/**
 * Normalizes text while preserving critical symbols like C++, C#, .NET, and negations.
 */
export function normalizeText(text: string): string {
  if (!text) return "";

  // 1. Unicode NFKD normalization
  let normalized = text.normalize("NFKD").toLowerCase();

  // 2. Protect technical terms that include punctuation (C++, C#, .NET, Node.js, C language)
  // Note: + and # are non-word characters, so word boundary \b doesn't work after them.
  normalized = normalized
    .replace(/(?:^|(?<=\s|[^\w]))c\+\+(?=$|[\s?!.,;])/gi, " __cpp__ ")
    .replace(/(?:^|(?<=\s|[^\w]))c#(?=$|[\s?!.,;])/gi, " __csharp__ ")
    .replace(/(?:^|(?<=\s|[^\w]))\.net(?=$|[\s?!.,;])/gi, " __dotnet__ ")
    .replace(/\bnode(?:\.js)?\b/gi, " __nodejs__ ")
    .replace(/\breact(?:\.js)?\b/gi, " __react__ ")
    .replace(/\bvue(?:\.js)?\b/gi, " __vue__ ")
    .replace(/\bnext(?:\.js)?\b/gi, " __nextjs__ ")
    .replace(/\bpostgres(?:ql)?\b/gi, " __postgres__ ")
    .replace(/\bpg_?vector\b/gi, " __pgvector__ ")
    .replace(/\bfast_?api\b/gi, " __fastapi__ ")
    .replace(/\btailwind(?:_?css)?\b/gi, " __tailwindcss__ ")
    .replace(/\btype_?script\b/gi, " __typescript__ ")
    .replace(/\bjava_?script\b/gi, " __javascript__ ")
    .replace(
      /(?:^|(?<=\s|[^\w]))\bc\b(?=\s+(?:programming|language|code|developer))/gi,
      " __clang__ ",
    );

  // 3. Normalize common contractions and negations
  normalized = normalized
    .replace(/\bcan['’]t\b/g, "can not")
    .replace(/\bwon['’]t\b/g, "will not")
    .replace(/\bdon['’]t\b/g, "do not")
    .replace(/\bdoesn['’]t\b/g, "does not")
    .replace(/\bisn['’]t\b/g, "is not")
    .replace(/\baren['’]t\b/g, "are not");

  // 4. Remove surrounding punctuation but preserve underscores used in protected tokens
  normalized = normalized.replace(/[^\w\s_]/g, " ");

  // 5. Restore protected technical terms
  normalized = normalized.replace(/__([a-z0-9]+)__/g, "$1");

  // 6. Collapse consecutive whitespace
  return normalized.trim().replace(/\s+/g, " ");
}

/**
 * Tokenizes normalized text into array of clean words.
 */
export function tokenize(text: string): string[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  return norm.split(" ").filter((t) => t.length > 0);
}

/**
 * Checks if query is strictly a greeting.
 */
export function isGreetingQuery(query: string): boolean {
  const norm = normalizeText(query);
  if (!norm) return false;
  if (GREETINGS.has(norm)) return true;

  const tokens = tokenize(norm);
  if (tokens.length === 1 && GREETINGS.has(tokens[0])) return true;
  if (tokens.length === 2 && (tokens[0] === "hi" || tokens[0] === "hello" || tokens[0] === "hey")) {
    return tokens[1] === "there" || tokens[1] === "shani" || tokens[1] === "shangpt";
  }

  return false;
}

/**
 * Checks for exact query match against canonical questions and approved aliases.
 * Supports checking stripped conversational prefix for queries like "Hi, can I hire Shani?".
 */
export function matchExactOrAlias<T extends { id: string; question: string; aliases: string[] }>(
  rawQuery: string,
  entries: T[],
): { entry: T; method: "exact-question" | "exact-alias" } | null {
  const normQ = normalizeText(rawQuery);
  if (!normQ) return null;

  // Direct check
  for (const entry of entries) {
    if (normalizeText(entry.question) === normQ) {
      return { entry, method: "exact-question" };
    }
    for (const alias of entry.aliases) {
      if (normalizeText(alias) === normQ) {
        return { entry, method: "exact-alias" };
      }
    }
  }

  // Check prefix-stripped variant (e.g. "Hi, can I hire Shani?" -> "can I hire Shani?")
  const stripped = stripConversationalPrefix(rawQuery);
  const strippedNorm = normalizeText(stripped);
  if (strippedNorm && strippedNorm !== normQ) {
    for (const entry of entries) {
      if (normalizeText(entry.question) === strippedNorm) {
        return { entry, method: "exact-question" };
      }
      for (const alias of entry.aliases) {
        if (normalizeText(alias) === strippedNorm) {
          return { entry, method: "exact-alias" };
        }
      }
    }
  }

  return null;
}

/**
 * Computes a bounded lexical similarity score (0.0 to 1.0) using unique query tokens
 * to prevent word repetition from artificially inflating scores.
 */
export function computeBoundedLexicalOverlap(query: string, targetText: string): number {
  const rawQTokens = tokenize(query).filter((t) => !STOP_WORDS.has(t));
  const qUniqueTokens = Array.from(new Set(rawQTokens));
  const targetTokens = new Set(tokenize(targetText).filter((t) => !STOP_WORDS.has(t)));

  if (qUniqueTokens.length === 0 || targetTokens.size === 0) return 0;

  let matches = 0;
  for (const t of qUniqueTokens) {
    if (targetTokens.has(t)) {
      matches++;
    }
  }

  return matches / qUniqueTokens.length;
}

/**
 * Known technologies that are NOT part of Shani's public portfolio stack.
 */
const UNSUPPORTED_SKILLS = new Set([
  "golang",
  "go",
  "rust",
  "java",
  "csharp",
  "dotnet",
  "cpp",
  "clang",
  "ruby",
  "php",
  "swift",
  "kotlin",
]);

/**
 * Detects if a query asks about unsupported skills while strictly preserving distinct
 * terms (e.g. Java vs JavaScript, C vs C++ vs C#).
 */
export function detectUnsupportedTechQuery(query: string): string | null {
  const tokens = tokenize(query);
  const tokenSet = new Set(tokens);

  for (const t of tokens) {
    if (UNSUPPORTED_SKILLS.has(t)) {
      // Guard against false positive on "java" when the user asked about "javascript"
      if (t === "java") {
        // If the query does NOT contain the standalone word "java" (e.g. only "javascript")
        if (!query.toLowerCase().match(/\bjava\b(?!\s*script)/i)) {
          continue;
        }
      }
      // Guard against false positive on "go" as a regular English verb ("go to", "can he go")
      if (t === "go") {
        const lower = query.toLowerCase();
        if (!lower.match(/\b(?:golang|go\s+(?:language|programming|lang|code|developer))\b/i)) {
          continue;
        }
      }
      return t;
    }
  }
  return null;
}
