// src/lib/worker-client.ts
// Client controller for ShanGPT Web Worker with main-thread instant fast-path and cache

import type { DecisionResult, FAQEntry, FAQCategory } from "./faq-schema";
import type { WorkerInMessage, WorkerOutMessage } from "../workers/shani-gpt.worker";
import { isGreetingQuery, matchExactOrAlias, detectUnsupportedTechQuery } from "./nlp";
import { GREETING_MESSAGE, DEFAULT_SUGGESTIONS, deriveSuggestions } from "./retrieval-engine";
import { globalResponseCache } from "./response-cache";

export type ClientModelState = "idle" | "loading" | "ready" | "error";

export class ShanGPTClient {
  private worker: Worker | null = null;
  private modelState: ClientModelState = "idle";
  private deviceUsed?: "webgpu" | "wasm";
  private statusListeners = new Set<
    (state: ClientModelState, device?: "webgpu" | "wasm") => void
  >();
  private pendingRequests = new Map<
    string,
    { resolve: (res: DecisionResult) => void; reject: (err: unknown) => void }
  >();
  private faqMap: Record<string, FAQEntry> | null = null;
  private isSSR = typeof window === "undefined" || typeof Worker === "undefined";

  constructor() {
    this.eagerLoadFaqMap();
  }

  private async eagerLoadFaqMap(): Promise<Record<string, FAQEntry>> {
    if (this.faqMap) return this.faqMap;
    if (this.isSSR) return {};

    try {
      const res = await fetch("/knowledge-index.json");
      if (!res.ok) return {};
      const rawChunks: Array<{
        faqId: string;
        category: FAQCategory;
        question: string;
        answers: string[];
        answer: string;
        followUpIds: string[];
      }> = await res.json();
      const map: Record<string, FAQEntry> = {};
      for (const c of rawChunks) {
        if (!map[c.faqId]) {
          map[c.faqId] = {
            id: c.faqId,
            category: c.category,
            question: c.question,
            aliases: [],
            answers: c.answers || [c.answer],
            followUpIds: c.followUpIds || [],
          };
        }
      }
      this.faqMap = map;
      return map;
    } catch {
      return {};
    }
  }

  onStateChange(cb: (state: ClientModelState, device?: "webgpu" | "wasm") => void): () => void {
    this.statusListeners.add(cb);
    cb(this.modelState, this.deviceUsed);
    return () => this.statusListeners.delete(cb);
  }

  private setState(state: ClientModelState, device?: "webgpu" | "wasm"): void {
    this.modelState = state;
    this.deviceUsed = device;
    for (const listener of this.statusListeners) {
      listener(state, device);
    }
  }

  private getOrCreateWorker(): Worker | null {
    if (this.isSSR) return null;
    if (this.worker) return this.worker;

    try {
      this.worker = new Worker(new URL("../workers/shani-gpt.worker.ts", import.meta.url), {
        type: "module",
      });

      this.worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === "STATUS") {
          this.setState(msg.status, msg.device);
        } else if (msg.type === "RESULT") {
          const pending = this.pendingRequests.get(msg.requestId);
          if (pending) {
            this.pendingRequests.delete(msg.requestId);
            pending.resolve(msg.decision);
          }
        } else if (msg.type === "ERROR") {
          if (msg.requestId) {
            const pending = this.pendingRequests.get(msg.requestId);
            if (pending) {
              this.pendingRequests.delete(msg.requestId);
              pending.reject(new Error(msg.error));
            }
          }
        }
      };

      this.worker.onerror = (err) => {
        console.warn("[ShanGPT Client] Worker error:", err);
        this.setState("error");
      };

      return this.worker;
    } catch (err) {
      console.warn("[ShanGPT Client] Could not instantiate worker:", err);
      this.setState("error");
      return null;
    }
  }

  warmUp(): void {
    if (this.isSSR || this.modelState === "ready" || this.modelState === "loading") return;
    const w = this.getOrCreateWorker();
    if (w) {
      this.setState("loading");
      w.postMessage({ type: "INIT" });
    }
  }

  /**
   * High-speed query dispatcher:
   * 1. Checks memory cache (0ms)
   * 2. Checks greeting boundary (0ms)
   * 3. Checks direct question / approved alias match (0ms)
   * 4. Checks unsupported tech gate (0ms)
   * 5. Dispatches to Web Worker for off-thread neural vector search
   */
  async ask(query: string): Promise<DecisionResult> {
    const raw = query.trim();
    if (!raw) {
      return { decision: "fallback", suggestions: DEFAULT_SUGGESTIONS };
    }

    // 1. Memory Cache Hit (0ms)
    const cached = globalResponseCache.get(raw);
    if (cached) {
      return cached;
    }

    // 2. Greeting exact check (0ms)
    if (isGreetingQuery(raw)) {
      const res: DecisionResult = {
        decision: "answer",
        faqId: "greeting",
        answerText: GREETING_MESSAGE,
        suggestions: ["Who is Shani?", "What is your tech stack?", "What has he built?"],
        diagnostics: { method: "greeting" },
      };
      globalResponseCache.set(raw, res);
      return res;
    }

    // 2.5 Ambiguous availability check (0ms)
    const normQ = raw
      .toLowerCase()
      .replace(/[?.,!]/g, "")
      .trim()
      .replace(/\s+/g, " ");
    const AMBIGUOUS_AVAILABILITY = new Set([
      "is shani available",
      "is he available",
      "are you available",
      "shani available",
    ]);
    if (AMBIGUOUS_AVAILABILITY.has(normQ)) {
      const res: DecisionResult = {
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
      globalResponseCache.set(raw, res);
      return res;
    }

    // Ensure FAQ map is available for fast-path checks
    const faqs = await this.eagerLoadFaqMap();
    const faqEntries = Object.values(faqs);

    // 3. Exact Question or Alias Fast-Path (0ms)
    if (faqEntries.length > 0) {
      const directMatch = matchExactOrAlias(raw, faqEntries);
      if (directMatch) {
        const entry = directMatch.entry;
        const answer = globalResponseCache.pickAnswerVariant(entry.id, entry.answers);
        const res: DecisionResult = {
          decision: "answer",
          faqId: entry.id,
          answerText: answer,
          suggestions: deriveSuggestions(entry.id, entry.followUpIds, faqs),
          score: 1.0,
          diagnostics: { method: directMatch.method, topCandidateId: entry.id },
        };
        globalResponseCache.set(raw, res);
        return res;
      }
    }

    // 4. Unsupported Tech Gate (0ms)
    const unsupportedTech = detectUnsupportedTechQuery(raw);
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

      const qLower = raw.toLowerCase();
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

      const res: DecisionResult = {
        decision: "fallback",
        answerText,
        suggestions: ["What is your tech stack?", "What has he built?", "How can I contact Shani?"],
        diagnostics: { method: "semantic-vector", semanticScore: 0 },
      };
      globalResponseCache.set(raw, res);
      return res;
    }

    // 5. Neural Vector Search via Web Worker
    const worker = this.getOrCreateWorker();
    if (!worker) {
      return {
        decision: "fallback",
        answerText: "Local model worker unavailable in this environment.",
        suggestions: DEFAULT_SUGGESTIONS,
      };
    }

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const decisionPromise = new Promise<DecisionResult>((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject });
      const msg: WorkerInMessage = { type: "SEARCH", requestId, query: raw };
      worker.postMessage(msg);
    });

    try {
      const decision = await decisionPromise;
      // Select answer variant if entry has multiple
      if (decision.faqId && faqs[decision.faqId]) {
        const entry = faqs[decision.faqId];
        decision.answerText = globalResponseCache.pickAnswerVariant(entry.id, entry.answers);
      }
      globalResponseCache.set(raw, decision);
      return decision;
    } catch (_err: unknown) {
      this.pendingRequests.delete(requestId);
      return {
        decision: "fallback",
        answerText: "I encountered an issue processing that query. Please try asking again!",
        suggestions: DEFAULT_SUGGESTIONS,
      };
    }
  }

  cancelRequest(requestId: string): void {
    if (this.worker) {
      this.worker.postMessage({ type: "CANCEL", requestId });
    }
    this.pendingRequests.delete(requestId);
  }

  destroy(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pendingRequests.clear();
    this.statusListeners.clear();
  }
}

export const shangptClient = new ShanGPTClient();
