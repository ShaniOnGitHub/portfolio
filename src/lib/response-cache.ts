// src/lib/response-cache.ts
// Bounded query decision cache and answer variety selector

import { DecisionResult } from "./faq-schema";
import { normalizeText } from "./nlp";

interface CacheEntry {
  decision: DecisionResult;
  timestamp: number;
}

export class ResponseCache {
  private cache = new Map<string, CacheEntry>();
  private lastAnswerIndex = new Map<string, number>();
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private version: string;

  constructor(maxSize = 60, ttlMs = 1000 * 60 * 30, version = "2.0.0") {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
    this.version = version;
  }

  setVersion(newVersion: string): void {
    if (this.version !== newVersion) {
      this.version = newVersion;
      this.clear();
    }
  }

  getVersion(): string {
    return this.version;
  }

  getSize(): number {
    return this.cache.size;
  }

  has(query: string): boolean {
    const key = normalizeText(query);
    if (!key) return false;
    return this.cache.has(key);
  }

  get(query: string): DecisionResult | null {
    const key = normalizeText(query);
    if (!key) return null;

    const cached = this.cache.get(key);
    if (!cached) return null;

    if (Date.now() - cached.timestamp > this.ttlMs) {
      this.cache.delete(key);
      return null;
    }

    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, cached);
    return cached.decision;
  }

  set(query: string, decision: DecisionResult): void {
    const key = normalizeText(query);
    if (!key) return;

    // Do NOT cache transient model errors or failure messages
    if (
      decision.decision === "fallback" &&
      decision.answerText &&
      (decision.answerText.includes("encountered an issue") ||
        decision.answerText.includes("worker unavailable") ||
        decision.answerText.includes("failed to initialize"))
    ) {
      return;
    }

    if (this.cache.size >= this.maxSize) {
      // Evict oldest item (LRU)
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      decision,
      timestamp: Date.now(),
    });
  }

  /**
   * Selects an answer variant for an entry avoiding immediate repetition.
   */
  pickAnswerVariant(faqId: string, answers: string[]): string {
    if (!answers || answers.length === 0) return "";
    if (answers.length === 1) return answers[0];

    const prevIndex = this.lastAnswerIndex.get(faqId) ?? -1;
    const nextIndex = (prevIndex + 1) % answers.length;

    // Save for next selection
    this.lastAnswerIndex.set(faqId, nextIndex);
    return answers[nextIndex];
  }

  clear(): void {
    this.cache.clear();
    this.lastAnswerIndex.clear();
  }
}

export const globalResponseCache = new ResponseCache();
