// src/lib/retrieval-engine.ts
// Precision retrieval, uncertainty handling, aggregation by FAQ ID, and deliberate banter gating

import { FAQEntry, DecisionResult } from "./faq-schema";
import {
  normalizeText,
  isGreetingQuery,
  matchExactOrAlias,
  computeBoundedLexicalOverlap,
  detectUnsupportedTechQuery,
} from "./nlp";

export interface ChunkVector {
  faqId: string;
  text: string;
  type: "canonical" | "alias";
  category: "professional" | "banter" | "meta";
  vector: number[];
  question: string;
  answer: string;
  answers: string[];
  followUpIds: string[];
}

export interface RetrievalConfig {
  minSemanticFloor: number;
  lexicalWeight: number;
  acceptanceThreshold: number;
  clarificationMargin: number;
  banterConfidenceFloor: number;
}

export const DEFAULT_RETRIEVAL_CONFIG: RetrievalConfig = {
  minSemanticFloor: 0.38,
  lexicalWeight: 0.15,
  acceptanceThreshold: 0.43,
  clarificationMargin: 0.05,
  banterConfidenceFloor: 0.5,
};

export const FALLBACK_MESSAGE =
  "I don't have specific details on that exact question, but feel free to explore one of these topics or email Shani directly at roshaanali128@gmail.com:";

export const CLARIFICATION_PREFIX = "I have a couple of relevant topics on that — did you mean:";

export const GREETING_MESSAGE =
  "Hi! I'm ShaniGPT — ask me anything about Shani's work, background, tech stack, or projects. Or choose one of the suggestions below to get started!";

export const DEFAULT_SUGGESTIONS = [
  "Who is Shani?",
  "What is your tech stack?",
  "What has he built?",
  "How can I contact Shani?",
];

// Professional indicator terms that conflict with playful banter jokes
// Note: "available" and "availability" are omitted because they can refer to dating / dinner / hanging out
const PROFESSIONAL_KEYWORDS = new Set([
  "work",
  "hire",
  "hiring",
  "job",
  "intern",
  "internship",
  "resume",
  "cv",
  "experience",
  "project",
  "projects",
  "stack",
  "salary",
  "rate",
  "rates",
  "interview",
  "contract",
  "portfolio",
  "code",
]);

// Dating or playful intent terms that prevent accidental professional overrides
const DATING_OR_PLAYFUL_KEYWORDS = new Set([
  "date",
  "dating",
  "dinner",
  "girlfriend",
  "single",
  "marry",
  "marriage",
  "crush",
  "love",
  "wife",
  "proposal",
  "relationship",
  "handsome",
  "rizz",
  "attractive",
  "cute",
]);

// Ambiguous queries with no qualifying personal or professional context
const AMBIGUOUS_AVAILABILITY_QUERIES = new Set([
  "is shani available",
  "is he available",
  "are you available",
  "shani available",
]);

function dotProduct(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Derives clean, non-repeating suggestion questions from followUpIds
 */
export function deriveSuggestions(
  currentFaqId: string | undefined,
  followUpIds: string[] | undefined,
  faqMap: Record<string, FAQEntry>,
): string[] {
  const suggestions: string[] = [];
  const seen = new Set<string>();

  if (currentFaqId) seen.add(currentFaqId);

  if (followUpIds && Array.isArray(followUpIds)) {
    for (const fId of followUpIds) {
      if (seen.has(fId)) continue;
      const target = faqMap[fId];
      if (target && target.question) {
        seen.add(fId);
        suggestions.push(target.question);
      }
      if (suggestions.length >= 3) break;
    }
  }

  // Backfill with default suggestions if needed
  if (suggestions.length < 2) {
    for (const def of DEFAULT_SUGGESTIONS) {
      if (!suggestions.includes(def)) {
        suggestions.push(def);
      }
      if (suggestions.length >= 3) break;
    }
  }

  return suggestions;
}

/**
 * Evaluates a query through the multi-tiered retrieval engine.
 */
export function evaluateRetrievalDecision(
  rawQuery: string,
  queryVector: number[] | null,
  chunks: ChunkVector[],
  faqMap: Record<string, FAQEntry>,
  config: RetrievalConfig = DEFAULT_RETRIEVAL_CONFIG,
): DecisionResult {
  const normQ = normalizeText(rawQuery);

  // 1. Empty query guard
  if (!normQ) {
    return {
      decision: "fallback",
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  // 2. Greeting exact/boundary check (0ms)
  if (isGreetingQuery(rawQuery)) {
    return {
      decision: "answer",
      faqId: "greeting",
      answerText: GREETING_MESSAGE,
      suggestions: ["Who is Shani?", "What is your tech stack?", "What has he built?"],
      diagnostics: { method: "greeting" },
    };
  }

  // 3. Ambiguous availability check (without unsupported personal or professional assumptions)
  if (AMBIGUOUS_AVAILABILITY_QUERIES.has(normQ)) {
    return {
      decision: "clarify",
      answerText:
        "Are you asking about Shani's professional work availability (timing, starting dates) or personal availability?",
      suggestions: [
        "When is Shani available to start?",
        "Is Shani looking for a job?",
        "Can I date Shani?",
      ],
      score: 1.0,
      diagnostics: { method: "exact-alias", topCandidateId: "work-availability" },
    };
  }

  // 4. Exact question / Exact approved alias check (0ms)
  const faqEntries = Object.values(faqMap);
  const exactMatch = matchExactOrAlias(rawQuery, faqEntries);
  if (exactMatch) {
    const entry = exactMatch.entry;
    return {
      decision: "answer",
      faqId: entry.id,
      answerText: entry.answers[0],
      suggestions: deriveSuggestions(entry.id, entry.followUpIds, faqMap),
      score: 1.0,
      diagnostics: {
        method: exactMatch.method,
        topCandidateId: entry.id,
      },
    };
  }

  // 5. Unsupported technology detection (prevents false claims for Java, Go, Rust, C++, C#, .NET, etc.)
  const unsupportedTech = detectUnsupportedTechQuery(rawQuery);
  if (unsupportedTech) {
    const techName =
      unsupportedTech === "cpp"
        ? "C++"
        : unsupportedTech === "csharp"
          ? "C#"
          : unsupportedTech === "dotnet"
            ? ".NET"
            : unsupportedTech === "clang"
              ? "C"
              : unsupportedTech.charAt(0).toUpperCase() + unsupportedTech.slice(1);

    const qLower = rawQuery.toLowerCase();
    const mentionsPython = qLower.includes("python");
    const mentionsReact = qLower.includes("react") || qLower.includes("javascript");

    let answerText = "";
    if (mentionsPython) {
      answerText = `Shani's portfolio highlights production experience with Python (FastAPI), but this knowledge base does not have documented evidence regarding ${techName}. You can contact Shani directly at roshaanali128@gmail.com for specifics on his full technical background.`;
    } else if (mentionsReact) {
      answerText = `Shani works actively with React and JavaScript/TypeScript on the frontend, but this portfolio does not document evidence regarding ${techName}. Feel free to contact Shani directly at roshaanali128@gmail.com for details.`;
    } else {
      answerText = `Shani's portfolio highlights work primarily with Python (FastAPI), TypeScript, React, and PostgreSQL/pgvector. This knowledge base doesn't have documented evidence regarding ${techName}. You can reach out directly to Shani at roshaanali128@gmail.com for specifics on his background.`;
    }

    return {
      decision: "fallback",
      answerText,
      suggestions: ["What is your tech stack?", "What has he built?", "How can I contact Shani?"],
      diagnostics: { method: "semantic-vector", semanticScore: 0 },
    };
  }

  // If vector is not available (e.g., model still initializing or fallback mode)
  if (!queryVector || queryVector.length === 0) {
    return {
      decision: "fallback",
      answerText: FALLBACK_MESSAGE,
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  // 6. Compute candidate scores aggregated by FAQ ID
  const faqScores = new Map<
    string,
    {
      faqId: string;
      category: "professional" | "banter" | "meta";
      bestSemantic: number;
      bestLexical: number;
      combinedScore: number;
    }
  >();

  for (const chunk of chunks) {
    const semantic = dotProduct(queryVector, chunk.vector);
    const lexical = computeBoundedLexicalOverlap(rawQuery, chunk.text);

    // Apply lexical bonus only if semantic floor is met
    let combined = semantic;
    if (semantic >= config.minSemanticFloor) {
      combined = semantic * (1 - config.lexicalWeight) + lexical * config.lexicalWeight;
    }

    const existing = faqScores.get(chunk.faqId);
    if (!existing || combined > existing.combinedScore) {
      faqScores.set(chunk.faqId, {
        faqId: chunk.faqId,
        category: chunk.category,
        bestSemantic: semantic,
        bestLexical: lexical,
        combinedScore: combined,
      });
    }
  }

  // Sort candidates by score descending
  const candidates = Array.from(faqScores.values()).sort(
    (a, b) => b.combinedScore - a.combinedScore,
  );

  if (candidates.length === 0) {
    return {
      decision: "fallback",
      answerText: FALLBACK_MESSAGE,
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  // 7. Banter gatekeeping check:
  // Determine if query carries professional intent or dating intent
  const queryTokens = normQ.split(" ");
  const hasDatingIntent = queryTokens.some((t) => DATING_OR_PLAYFUL_KEYWORDS.has(t));
  const hasProfessionalIntent =
    !hasDatingIntent && queryTokens.some((t) => PROFESSIONAL_KEYWORDS.has(t));

  // Filter candidates for eligibility:
  // Banter candidates are ineligible if query carries professional intent or if below banterConfidenceFloor
  const eligibleCandidates = candidates.filter((c) => {
    if (c.category === "banter") {
      if (hasProfessionalIntent || c.bestSemantic < config.banterConfidenceFloor) {
        return false;
      }
    }
    return true;
  });

  if (eligibleCandidates.length === 0) {
    return {
      decision: "fallback",
      answerText: FALLBACK_MESSAGE,
      suggestions: DEFAULT_SUGGESTIONS,
      score: candidates[0]?.combinedScore,
      diagnostics: {
        method: "semantic-vector",
        semanticScore: candidates[0]?.bestSemantic,
        topCandidateId: candidates[0]?.faqId,
      },
    };
  }

  const top = eligibleCandidates[0];
  const runnerUp = eligibleCandidates.length > 1 ? eligibleCandidates[1] : null;
  const margin = runnerUp ? top.combinedScore - runnerUp.combinedScore : 1.0;

  // 8. Clarification check:
  // If top two distinct FAQ candidates have very close scores and represent distinct topics
  if (
    top.combinedScore >= config.acceptanceThreshold &&
    runnerUp &&
    runnerUp.combinedScore >= config.acceptanceThreshold - 0.04 &&
    margin < config.clarificationMargin &&
    top.faqId !== runnerUp.faqId
  ) {
    const topEntry = faqMap[top.faqId];
    const runnerUpEntry = faqMap[runnerUp.faqId];

    if (topEntry && runnerUpEntry) {
      return {
        decision: "clarify",
        faqId: top.faqId,
        answerText: `${CLARIFICATION_PREFIX} "${topEntry.question}" or "${runnerUpEntry.question}"?`,
        suggestions: [topEntry.question, runnerUpEntry.question],
        score: top.combinedScore,
        margin,
        diagnostics: {
          method: "semantic-vector",
          topCandidateId: top.faqId,
          runnerUpId: runnerUp.faqId,
        },
      };
    }
  }

  // 8. Acceptance vs Fallback threshold
  if (top.combinedScore < config.acceptanceThreshold) {
    return {
      decision: "fallback",
      answerText: FALLBACK_MESSAGE,
      suggestions: DEFAULT_SUGGESTIONS,
      score: top.combinedScore,
      diagnostics: {
        method: "semantic-vector",
        semanticScore: top.bestSemantic,
        topCandidateId: top.faqId,
      },
    };
  }

  // 9. Standard verified answer
  const chosenEntry = faqMap[top.faqId];
  if (!chosenEntry) {
    return {
      decision: "fallback",
      answerText: FALLBACK_MESSAGE,
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  return {
    decision: "answer",
    faqId: chosenEntry.id,
    answerText: chosenEntry.answers[0],
    suggestions: deriveSuggestions(chosenEntry.id, chosenEntry.followUpIds, faqMap),
    score: top.combinedScore,
    margin,
    diagnostics: {
      method: "semantic-vector",
      semanticScore: top.bestSemantic,
      lexicalScore: top.bestLexical,
      topCandidateId: top.faqId,
      runnerUpId: runnerUp?.faqId,
    },
  };
}
