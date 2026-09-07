// src/workers/shani-gpt.worker.ts
// Dedicated Web Worker for off-main-thread model loading, query embedding, and vector retrieval

import type { DecisionResult, FAQEntry } from "../lib/faq-schema";
import { evaluateRetrievalDecision, ChunkVector } from "../lib/retrieval-engine";

export type WorkerInMessage =
  | { type: "INIT" }
  | { type: "SEARCH"; requestId: string; query: string }
  | { type: "CANCEL"; requestId: string };

export type WorkerOutMessage =
  | {
      type: "STATUS";
      status: "idle" | "loading" | "ready" | "error";
      message?: string;
      device?: "webgpu" | "wasm";
    }
  | { type: "RESULT"; requestId: string; decision: DecisionResult; durationMs: number }
  | { type: "ERROR"; requestId?: string; error: string };

type ExtractorFn = (
  texts: string | string[],
  opts?: Record<string, unknown>,
) => Promise<{
  tolist?: () => number[][];
  data: Float32Array;
  dims: number[];
}>;

let _extractor: ExtractorFn | null = null;
let _chunks: ChunkVector[] | null = null;
let _faqMap: Record<string, FAQEntry> | null = null;
let _initPromise: Promise<void> | null = null;
const _cancelledRequestIds = new Set<string>();
let _deviceUsed: "webgpu" | "wasm" = "wasm";

async function initWorker(): Promise<void> {
  if (_extractor && _chunks && _faqMap) return;
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    postMessage({
      type: "STATUS",
      status: "loading",
      message: "Fetching knowledge base and model...",
    });

    try {
      // 1. Fetch knowledge chunks and full manifest
      const res = await fetch("/knowledge-index.json");
      if (!res.ok) throw new Error(`Failed to load knowledge index: ${res.status}`);
      const rawChunks: ChunkVector[] = await res.json();
      _chunks = rawChunks;

      // Build local FAQ map from chunks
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
      _faqMap = map;

      // 2. Load Transformers.js
      const { pipeline, env } = await import("@xenova/transformers");
      env.allowLocalModels = false;
      env.useBrowserCache = true;

      const navWithGpu = typeof navigator !== "undefined" && "gpu" in navigator && !!navigator.gpu;

      if (navWithGpu) {
        try {
          _extractor = (await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
            quantized: true,
            device: "webgpu",
          })) as unknown as ExtractorFn;
          _deviceUsed = "webgpu";
        } catch (gpuErr) {
          console.warn(
            "[ShanGPT Worker] WebGPU initialization failed, falling back to WASM/CPU:",
            gpuErr,
          );
          _extractor = (await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
            quantized: true,
          })) as unknown as ExtractorFn;
          _deviceUsed = "wasm";
        }
      } else {
        _extractor = (await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
          quantized: true,
        })) as unknown as ExtractorFn;
        _deviceUsed = "wasm";
      }

      postMessage({
        type: "STATUS",
        status: "ready",
        device: _deviceUsed,
        message: `Model ready (${_deviceUsed.toUpperCase()}) with ${_chunks.length} chunks.`,
      });
    } catch (err: unknown) {
      _initPromise = null;
      _extractor = null;
      const errorMsg = err instanceof Error ? err.message : String(err);
      postMessage({ type: "STATUS", status: "error", message: errorMsg });
      throw err;
    }
  })();

  return _initPromise;
}

async function handleSearch(requestId: string, query: string): Promise<void> {
  const start = performance.now();

  try {
    await initWorker();

    if (_cancelledRequestIds.has(requestId)) {
      _cancelledRequestIds.delete(requestId);
      return;
    }

    if (!_extractor) {
      throw new Error("Model extractor failed to initialize.");
    }

    // Embed query
    const out = await _extractor(query, { pooling: "mean", normalize: true });
    const queryVec: number[] = out.tolist
      ? out.tolist()[0]
      : Array.from(out.data.slice(0, out.dims[1]));

    if (_cancelledRequestIds.has(requestId)) {
      _cancelledRequestIds.delete(requestId);
      return;
    }

    // Run decision engine
    const decision = evaluateRetrievalDecision(query, queryVec, _chunks!, _faqMap!);
    const durationMs = performance.now() - start;

    postMessage({
      type: "RESULT",
      requestId,
      decision,
      durationMs,
    });
  } catch (err: unknown) {
    if (_cancelledRequestIds.has(requestId)) {
      _cancelledRequestIds.delete(requestId);
      return;
    }
    const errorMsg = err instanceof Error ? err.message : String(err);
    postMessage({
      type: "ERROR",
      requestId,
      error: errorMsg,
    });
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "INIT") {
    initWorker().catch(() => {});
  } else if (msg.type === "SEARCH") {
    handleSearch(msg.requestId, msg.query);
  } else if (msg.type === "CANCEL") {
    _cancelledRequestIds.add(msg.requestId);
  }
};
