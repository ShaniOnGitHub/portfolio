// src/lib/faq-schema.ts
// Strongly typed schema for ShanGPT Knowledge Base

export type FAQCategory = "professional" | "banter" | "meta";

export interface FAQEntry {
  id: string;
  category: FAQCategory;
  question: string;
  aliases: string[];
  answers: string[];
  followUpIds: string[];
  unsupportedSkills?: string[];
}

export interface FAQDatabase {
  version: string;
  updatedAt: string;
  entries: FAQEntry[];
}

export interface DecisionResult {
  decision: "answer" | "clarify" | "fallback";
  faqId?: string;
  answerText?: string;
  suggestions: string[];
  score?: number;
  margin?: number;
  diagnostics?: {
    method: "exact-question" | "exact-alias" | "chip-id" | "greeting" | "semantic-vector";
    semanticScore?: number;
    lexicalScore?: number;
    topCandidateId?: string;
    runnerUpId?: string;
  };
}

export function validateFAQDatabase(db: FAQDatabase): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const idSet = new Set<string>();
  const aliasToId = new Map<string, string>();

  for (const entry of db.entries) {
    // Check ID
    if (!entry.id || typeof entry.id !== "string") {
      errors.push(`Entry missing valid ID: ${JSON.stringify(entry)}`);
      continue;
    }
    if (idSet.has(entry.id)) {
      errors.push(`Duplicate FAQ ID detected: "${entry.id}"`);
    }
    idSet.add(entry.id);

    // Check Question
    if (!entry.question || entry.question.trim().length === 0) {
      errors.push(`Entry "${entry.id}" has empty canonical question.`);
    }

    // Check Answers
    if (!Array.isArray(entry.answers) || entry.answers.length === 0) {
      errors.push(`Entry "${entry.id}" has no answers defined.`);
    } else {
      entry.answers.forEach((ans, idx) => {
        if (!ans || ans.trim().length === 0) {
          errors.push(`Entry "${entry.id}" answer at index ${idx} is empty.`);
        }
      });
    }

    // Check Category
    if (!["professional", "banter", "meta"].includes(entry.category)) {
      errors.push(`Entry "${entry.id}" has invalid category "${entry.category}".`);
    }

    // Check Aliases & detect collisions
    const normCanonical = entry.question
      .toLowerCase()
      .replace(/[?.,!]/g, "")
      .trim();
    if (aliasToId.has(normCanonical) && aliasToId.get(normCanonical) !== entry.id) {
      errors.push(
        `Collision: question "${entry.question}" of "${entry.id}" matches existing entry "${aliasToId.get(normCanonical)}"`,
      );
    }
    aliasToId.set(normCanonical, entry.id);

    if (Array.isArray(entry.aliases)) {
      for (const alias of entry.aliases) {
        const normAlias = alias
          .toLowerCase()
          .replace(/[?.,!]/g, "")
          .trim();
        if (!normAlias) continue;
        if (aliasToId.has(normAlias) && aliasToId.get(normAlias) !== entry.id) {
          errors.push(
            `Alias collision: "${alias}" in "${entry.id}" already assigned to "${aliasToId.get(normAlias)}"`,
          );
        }
        aliasToId.set(normAlias, entry.id);
      }
    }
  }

  // Validate followUpIds references
  for (const entry of db.entries) {
    if (Array.isArray(entry.followUpIds)) {
      for (const fId of entry.followUpIds) {
        if (!idSet.has(fId)) {
          errors.push(
            `Entry "${entry.id}" has broken followUpId reference to non-existent ID "${fId}".`,
          );
        }
        if (fId === entry.id) {
          errors.push(`Entry "${entry.id}" self-references its own ID in followUpIds.`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
