import { useState, useEffect, useMemo } from "react";
import { GitCommit, Flame, Calendar, ArrowUpRight, Github, Sparkles } from "lucide-react";
import defaultContributionsData from "@/data/github-contributions.json";

interface ContributionDay {
  date: string;
  count: number;
  level: number;
}

interface ContributionsPayload {
  total: {
    [key: string]: number;
  };
  contributions: ContributionDay[];
}

export function GithubContributions() {
  const [data, setData] = useState<ContributionsPayload>(
    defaultContributionsData as ContributionsPayload,
  );
  const [isLive, setIsLive] = useState(false);
  const [hoveredDay, setHoveredDay] = useState<ContributionDay | null>(null);

  // Background fetch for fresh GitHub contributions
  useEffect(() => {
    let cancelled = false;
    async function fetchLiveContributions() {
      try {
        const res = await fetch(
          "https://github-contributions-api.jogruber.de/v4/ShaniOnGitHub?y=last",
        );
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled && json && json.contributions && json.contributions.length > 0) {
          setData(json);
          setIsLive(true);
        }
      } catch {
        // Fallback to bundled snapshot gracefully
      }
    }

    fetchLiveContributions();
    return () => {
      cancelled = true;
    };
  }, []);

  // Compute metrics from contribution history
  const { totalContributions, maxDay, currentStreak, longestStreak, weeks } = useMemo(() => {
    const list = data.contributions || [];
    let total = data.total?.lastYear ?? 0;
    if (!total && list.length > 0) {
      total = list.reduce((acc, cur) => acc + cur.count, 0);
    }

    let max: ContributionDay = { date: "", count: 0, level: 0 };
    let curStreak = 0;
    let maxStreak = 0;
    let tempStreak = 0;

    // Check active streak from end backwards
    for (let i = list.length - 1; i >= 0; i--) {
      const day = list[i];
      if (day.count > 0) {
        curStreak++;
      } else if (i === list.length - 1) {
        // Current day might be 0 so far today
        continue;
      } else {
        break;
      }
    }

    // Longest streak & max day
    for (const day of list) {
      if (day.count > max.count) {
        max = day;
      }
      if (day.count > 0) {
        tempStreak++;
        if (tempStreak > maxStreak) maxStreak = tempStreak;
      } else {
        tempStreak = 0;
      }
    }

    // Group into 7-day columns (weeks)
    const weekCols: ContributionDay[][] = [];
    let currentWeek: ContributionDay[] = [];

    // Align to Sunday start
    if (list.length > 0) {
      const firstDayOfWeek = new Date(list[0].date).getDay();
      // Pad beginning if not starting on Sunday
      for (let p = 0; p < firstDayOfWeek; p++) {
        currentWeek.push({ date: "", count: -1, level: -1 });
      }
    }

    for (const day of list) {
      currentWeek.push(day);
      if (currentWeek.length === 7) {
        weekCols.push(currentWeek);
        currentWeek = [];
      }
    }

    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) {
        currentWeek.push({ date: "", count: -1, level: -1 });
      }
      weekCols.push(currentWeek);
    }

    return {
      totalContributions: total,
      maxDay: max,
      currentStreak: curStreak,
      longestStreak: maxStreak,
      weeks: weekCols,
    };
  }, [data]);

  // Compute month labels aligned with week columns
  const monthLabels = useMemo(() => {
    const labels: { text: string; colIndex: number }[] = [];
    let lastMonth = -1;

    weeks.forEach((week, index) => {
      const validDay = week.find((d) => d.date && d.count >= 0);
      if (!validDay) return;
      const month = new Date(validDay.date).getMonth();
      if (month !== lastMonth) {
        const monthName = new Date(validDay.date).toLocaleDateString("en-US", { month: "short" });
        labels.push({ text: monthName, colIndex: index });
        lastMonth = month;
      }
    });

    return labels;
  }, [weeks]);

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "";
    const [y, m, d] = dateStr.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const getCellColor = (level: number) => {
    switch (level) {
      case 1:
        return "bg-ember/25 border-ember/30 hover:bg-ember/40";
      case 2:
        return "bg-ember/50 border-ember/55 hover:bg-ember/65";
      case 3:
        return "bg-ember/75 border-ember/80 shadow-[0_0_8px_oklch(0.68_0.19_42/0.4)] hover:bg-ember/90";
      case 4:
        return "bg-ember border-amber-300 shadow-[0_0_12px_oklch(0.68_0.19_42/0.65)] hover:brightness-110";
      default:
        return "bg-muted/15 border-border/30 hover:border-border/80";
    }
  };

  return (
    <section id="contributions" className="relative z-10 mx-auto max-w-7xl px-6 py-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="kicker flex items-center gap-2">
            <Github className="h-3.5 w-3.5 text-ember" />: open source & activity
          </p>
          <h2 className="mt-3 text-4xl font-bold sm:text-5xl">Shipping in the open.</h2>
          <p className="mt-2 text-sm text-muted-foreground max-w-xl">
            Real-time GitHub commit activity, active open-source repositories, and code
            contributions shipped over the past year.
          </p>
        </div>

        <a
          href="https://github.com/ShaniOnGitHub"
          target="_blank"
          rel="noreferrer noopener"
          className="mono group inline-flex items-center gap-2 rounded-xl border border-border bg-card/60 px-4 py-2 text-sm text-muted-foreground transition-all hover:border-ember/40 hover:text-foreground hover:shadow-[0_0_20px_-5px_oklch(0.68_0.19_42/0.25)]"
        >
          <Github className="h-4 w-4 text-foreground transition-transform group-hover:scale-110" />
          <span>@ShaniOnGitHub</span>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-ember" />
        </a>
      </div>

      {/* Metrics Row */}
      <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card/40 p-4 backdrop-blur-sm transition-all hover:border-ember/30">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="mono text-xs uppercase tracking-wider">Year Contributions</span>
            <GitCommit className="h-4 w-4 text-ember" />
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-foreground">
            {totalContributions}+
          </div>
          <p className="mono mt-1 text-[11px] text-muted-foreground">Commits, PRs & reviews</p>
        </div>

        <div className="rounded-xl border border-border bg-card/40 p-4 backdrop-blur-sm transition-all hover:border-ember/30">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="mono text-xs uppercase tracking-wider">Longest Streak</span>
            <Flame className="h-4 w-4 text-ember" />
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-foreground">
            {longestStreak}{" "}
            <span className="text-base font-normal text-muted-foreground">days</span>
          </div>
          <p className="mono mt-1 text-[11px] text-muted-foreground">Consecutive days active</p>
        </div>

        <div className="rounded-xl border border-border bg-card/40 p-4 backdrop-blur-sm transition-all hover:border-ember/30">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="mono text-xs uppercase tracking-wider">Peak Velocity</span>
            <Sparkles className="h-4 w-4 text-ember" />
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-foreground">
            {maxDay.count}{" "}
            <span className="text-base font-normal text-muted-foreground">commits</span>
          </div>
          <p className="mono mt-1 text-[11px] text-muted-foreground truncate">
            {maxDay.date ? formatDate(maxDay.date) : "Single day record"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card/40 p-4 backdrop-blur-sm transition-all hover:border-ember/30">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="mono text-xs uppercase tracking-wider">Active Repositories</span>
            <Calendar className="h-4 w-4 text-ember" />
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-foreground">8+</div>
          <p className="mono mt-1 text-[11px] text-muted-foreground">AI agents, RAG & Web apps</p>
        </div>
      </div>

      {/* Heatmap Card */}
      <div className="mt-6 rounded-2xl border border-border bg-card/50 p-6 shadow-xl backdrop-blur-md transition-all hover:border-ember/40 hover:shadow-[0_0_40px_-10px_oklch(0.68_0.19_42/0.2)]">
        {/* Active Inspection / Hover Bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3 min-h-[36px]">
          <div className="mono flex items-center gap-2 text-xs">
            <span className="h-2 w-2 rounded-full bg-ember animate-pulse" />
            <span className="text-muted-foreground">Activity detail:</span>
            {hoveredDay ? (
              <span className="font-semibold text-foreground">
                <span className="text-ember font-bold">{hoveredDay.count}</span> contributions on{" "}
                {formatDate(hoveredDay.date)}
              </span>
            ) : (
              <span className="text-muted-foreground/80">
                Hover over any square in the timeline to inspect contributions
              </span>
            )}
          </div>

          <div className="mono flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="dot-live" />
            {isLive ? "Live synced with GitHub API" : "Cached GitHub activity snapshot"}
          </div>
        </div>

        {/* The Grid Canvas */}
        <div className="overflow-x-auto pb-2 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-border">
          <div className="inline-block min-w-[720px] select-none">
            {/* Month Headers */}
            <div className="flex pl-8 text-[10px] text-muted-foreground mono mb-1.5 h-4 relative">
              {monthLabels.map((lbl, idx) => (
                <div
                  key={idx}
                  style={{
                    position: "absolute",
                    left: `${lbl.colIndex * 14.5 + 32}px`,
                  }}
                  className="whitespace-nowrap"
                >
                  {lbl.text}
                </div>
              ))}
            </div>

            {/* Grid with Day Labels */}
            <div className="flex gap-2">
              {/* Day of Week Labels */}
              <div className="flex flex-col justify-between py-0.5 text-[9px] text-muted-foreground/80 mono w-6 select-none">
                <span className="h-3 leading-3"></span>
                <span className="h-3 leading-3">Mon</span>
                <span className="h-3 leading-3"></span>
                <span className="h-3 leading-3">Wed</span>
                <span className="h-3 leading-3"></span>
                <span className="h-3 leading-3">Fri</span>
                <span className="h-3 leading-3"></span>
              </div>

              {/* 52 Columns */}
              <div className="flex gap-[3.5px]">
                {weeks.map((week, wIdx) => (
                  <div key={wIdx} className="flex flex-col gap-[3.5px]">
                    {week.map((day, dIdx) => {
                      if (day.count < 0) {
                        return (
                          <div
                            key={dIdx}
                            className="h-3 w-3 rounded-[3px] bg-transparent"
                            aria-hidden="true"
                          />
                        );
                      }

                      return (
                        <div
                          key={dIdx}
                          onMouseEnter={() => setHoveredDay(day)}
                          onMouseLeave={() => setHoveredDay(null)}
                          className={`h-3 w-3 rounded-[3px] border transition-all duration-150 cursor-pointer ${getCellColor(
                            day.level,
                          )} ${
                            hoveredDay?.date === day.date
                              ? "scale-125 z-20 ring-2 ring-ember"
                              : "hover:scale-115"
                          }`}
                          title={`${day.count} contributions on ${day.date}`}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Legend and Repo highlights */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-border/50 pt-4 text-xs">
          <div className="mono flex items-center gap-3 text-muted-foreground">
            <span>Featured Open Repos:</span>
            <div className="flex flex-wrap gap-2">
              {[
                { name: "ContractClaw", desc: "AI Contract Review" },
                { name: "foodie", desc: "ChromaDB + Groq RAG" },
                { name: "support-automation-agent", desc: "FastAPI + Gemini" },
                { name: "memory-jar", desc: "Next.js + Prisma" },
              ].map((repo) => (
                <a
                  key={repo.name}
                  href={`https://github.com/ShaniOnGitHub/${repo.name}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-secondary/40 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-ember/40 hover:text-foreground"
                >
                  <span className="font-semibold">{repo.name}</span>
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </a>
              ))}
            </div>
          </div>

          <div className="mono flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>Less</span>
            <div className="flex items-center gap-1">
              <div className="h-2.5 w-2.5 rounded-[2px] bg-muted/15 border border-border/30" />
              <div className="h-2.5 w-2.5 rounded-[2px] bg-ember/25 border border-ember/30" />
              <div className="h-2.5 w-2.5 rounded-[2px] bg-ember/50 border border-ember/55" />
              <div className="h-2.5 w-2.5 rounded-[2px] bg-ember/75 border border-ember/80" />
              <div className="h-2.5 w-2.5 rounded-[2px] bg-ember border border-amber-300" />
            </div>
            <span>More</span>
          </div>
        </div>
      </div>
    </section>
  );
}
