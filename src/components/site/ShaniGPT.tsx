import { useEffect, useRef, useState } from "react";
import { Send, Sparkles } from "lucide-react";
import { shangptClient, ClientModelState } from "../../lib/worker-client";

type Msg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  suggestions?: string[];
  decision?: "answer" | "clarify" | "fallback";
};

const CHIPS = [
  "Who is Shani?",
  "What is your tech stack?",
  "What has he built?",
  "What certifications does he have?",
  "How can I contact Shani?",
];

export function ShaniGPT() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [searching, setSearching] = useState(false);
  const [modelState, setModelState] = useState<ClientModelState>("idle");
  const [deviceUsed, setDeviceUsed] = useState<"webgpu" | "wasm">();
  const [showLoader, setShowLoader] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, searching]);

  // Subscribe to worker client status
  useEffect(() => {
    const unsub = shangptClient.onStateChange((state, device) => {
      setModelState(state);
      if (device) setDeviceUsed(device);
    });
    return () => unsub();
  }, []);

  // Preload worker and model during idle browser time
  useEffect(() => {
    const timer = setTimeout(() => {
      if (typeof window !== "undefined") {
        if ("requestIdleCallback" in window) {
          window.requestIdleCallback(() => shangptClient.warmUp());
        } else {
          shangptClient.warmUp();
        }
      }
    }, 200);
    return () => clearTimeout(timer);
  }, []);

  async function send(text: string) {
    const q = text.trim();
    if (!q || searching) return;

    const userMsgId = `user_${Date.now()}`;
    setMessages((m) => [...m, { id: userMsgId, role: "user", content: q }]);
    setInput("");

    // Start search
    setSearching(true);
    setShowLoader(true);

    try {
      const decision = await shangptClient.ask(q);
      setMessages((m) => [
        ...m,
        {
          id: `bot_${Date.now()}`,
          role: "assistant",
          content: decision.answerText || "I don't have details on that right now.",
          suggestions: decision.suggestions,
          decision: decision.decision,
        },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        {
          id: `bot_${Date.now()}`,
          role: "assistant",
          content: "Something went wrong processing your request. Please try again.",
          suggestions: CHIPS.slice(0, 3),
          decision: "fallback",
        },
      ]);
    } finally {
      setSearching(false);
      setShowLoader(false);
    }
  }

  return (
    <section id="ask" className="relative z-10 mx-auto max-w-4xl px-6 py-16">
      {/* Header */}
      <div className="text-center">
        <p className="kicker justify-center">
          <span className="dot-live" /> Ask ShanGPT
        </p>
        <h2 className="mt-4 text-3xl font-bold sm:text-4xl">Ask me anything.</h2>
        <p className="mono mt-2 text-xs text-muted-foreground/60 flex items-center justify-center gap-1.5">
          <span>Runs 100% in your browser</span>
          <span>•</span>
          <span>Off-thread Web Worker</span>
          {deviceUsed && (
            <>
              <span>•</span>
              <span className="uppercase text-ember font-semibold">{deviceUsed}</span>
            </>
          )}
        </p>
      </div>

      {/* Quick-prompt chips */}
      <div className="mt-8 flex gap-2 overflow-x-auto pb-2 md:flex-wrap md:justify-center md:overflow-visible">
        {CHIPS.map((c) => (
          <button
            key={c}
            onClick={() => send(c)}
            disabled={searching}
            className="mono shrink-0 rounded-full border border-border bg-card/60 px-4 py-2 text-xs text-muted-foreground transition-all hover:border-ember/50 hover:text-foreground hover:shadow-[0_0_16px_oklch(0.68_0.19_42/0.15)] disabled:opacity-50"
          >
            {c}
          </button>
        ))}
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="mt-6 flex items-center gap-2 rounded-2xl border border-border bg-card/70 p-2 shadow-[0_0_40px_oklch(0.68_0.19_42/0.08)] backdrop-blur"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onFocus={() => shangptClient.warmUp()}
          placeholder="Ask about Shani's tech stack, projects, or fun easter eggs..."
          className="mono flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground/70"
        />
        <button
          type="submit"
          disabled={searching || !input.trim()}
          className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          aria-label="Send"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>

      {/* Model loading banner */}
      {modelState === "loading" && !searching && showLoader && (
        <p className="mono mt-3 text-center text-xs text-muted-foreground/60 animate-pulse">
          Warming up local AI model in background worker...
        </p>
      )}

      {/* Chat log */}
      {(messages.length > 0 || searching) && (
        <div
          ref={logRef}
          className="mono mt-6 max-h-[440px] space-y-3 overflow-y-auto rounded-2xl border border-border bg-card/40 p-4 text-sm"
        >
          {messages.map((m) => (
            <div
              key={m.id}
              className={
                m.role === "user"
                  ? "ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-secondary px-4 py-2.5 text-foreground"
                  : "mr-auto max-w-[88%] rounded-2xl rounded-tl-sm border border-ember/20 bg-background/70 px-4 py-3 text-foreground"
              }
            >
              <div>{m.content}</div>

              {/* Follow-up suggestion pills */}
              {m.role === "assistant" && m.suggestions && m.suggestions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/40 pt-2.5">
                  <span className="w-full text-[10px] text-muted-foreground/70 mb-0.5 flex items-center gap-1">
                    <Sparkles className="h-3 w-3 text-ember" />
                    {m.decision === "clarify" ? "Did you mean:" : "Suggested next:"}
                  </span>
                  {m.suggestions.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      disabled={searching}
                      className="mono rounded-lg border border-border/80 bg-card/70 px-2.5 py-1 text-[11px] text-muted-foreground transition-all hover:border-ember/60 hover:text-foreground hover:bg-card active:scale-[0.98] disabled:opacity-50"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {searching && (
            <div className="mr-auto max-w-[85%] rounded-2xl rounded-tl-sm border border-ember/20 bg-background/60 px-4 py-2.5 text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <span className="dot-live animate-pulse" />
                {modelState === "loading" ? "Warming up local engine..." : "Searching…"}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
