// scripts/eval-fixtures.ts
// Structured evaluation dataset for ShanGPT:
// 1. Canonical: All 93 canonical FAQ questions
// 2. Calibration: 10 small calibration cases for threshold choices
// 3. Regression: 15 targeted boundary & edge queries (Directive 4)
// 4. Heldout: 35 fresh natural language queries (paraphrases, mixed intents, short questions, typos, out-of-domain)

import fs from "node:fs";
import path from "node:path";

export interface EvalFixture {
  id: string;
  type: "canonical" | "calibration" | "regression" | "heldout";
  query: string;
  expectedCategory:
    "professional" | "banter" | "meta" | "unsupported" | "greeting" | "fallback" | "clarify";
  acceptableIds: string[];
  forbiddenCategories?: string[];
  notes?: string;
}

// ─── 1. Canonical Fixtures (Loaded dynamically from faqs.json) ────────────────
const faqsPath = path.resolve(process.cwd(), "src", "data", "faqs.json");
const faqsData = JSON.parse(fs.readFileSync(faqsPath, "utf-8"));

export const CANONICAL_FIXTURES: EvalFixture[] = faqsData.entries.map(
  (entry: { id: string; question: string; category: string }) => ({
    id: `canonical-${entry.id}`,
    type: "canonical" as const,
    query: entry.question,
    expectedCategory: entry.category as EvalFixture["expectedCategory"],
    acceptableIds: [entry.id],
    notes: `Canonical question for FAQ ${entry.id}`,
  }),
);

// ─── 2. Calibration Set (10 Representative tuning cases) ───────────────────────
export const CALIBRATION_FIXTURES: EvalFixture[] = [
  {
    id: "calib-01",
    type: "calibration",
    query: "what is roshaan's background?",
    expectedCategory: "professional",
    acceptableIds: ["shani-identity"],
  },
  {
    id: "calib-02",
    type: "calibration",
    query: "can he build apps in react?",
    expectedCategory: "professional",
    acceptableIds: ["frontend-stack", "full-stack-capabilities"],
  },
  {
    id: "calib-03",
    type: "calibration",
    query: "is he available for hire as an intern?",
    expectedCategory: "professional",
    acceptableIds: ["internship-available", "job-seeking"],
  },
  {
    id: "calib-04",
    type: "calibration",
    query: "does he no pythun?", // typo
    expectedCategory: "professional",
    acceptableIds: ["programming-languages", "ai-stack"],
  },
  {
    id: "calib-05",
    type: "calibration",
    query: "shani ki bandi hai?", // Roman Urdu banter
    expectedCategory: "banter",
    acceptableIds: ["banter-girlfriend", "banter-single"],
  },
  {
    id: "calib-06",
    type: "calibration",
    query: "shani larka hai ya larki?", // Roman Urdu banter
    expectedCategory: "banter",
    acceptableIds: ["banter-gay", "shani-identity"],
  },
  {
    id: "calib-07",
    type: "calibration",
    query: "can you roast shani for me?",
    expectedCategory: "banter",
    acceptableIds: ["banter-roast-me"],
  },
  {
    id: "calib-08",
    type: "calibration",
    query: "what is his experience with dental clinics?",
    expectedCategory: "professional",
    acceptableIds: ["dentraflow-sales", "dentraflow-overview", "freelance-client-experience"],
  },
  {
    id: "calib-09",
    type: "calibration",
    query: "tell me about his proctoring project SmartExam",
    expectedCategory: "professional",
    acceptableIds: ["smartexam-details", "smartexam-defense"],
  },
  {
    id: "calib-10",
    type: "calibration",
    query: "how does this in-browser chatbot work without servers?",
    expectedCategory: "meta",
    acceptableIds: ["how-shangpt-works"],
  },
];

// ─── 3. Regression Set (15 Tricky boundary & Directive 4 cases) ───────────────
export const REGRESSION_FIXTURES: EvalFixture[] = [
  {
    id: "regr-01",
    type: "regression",
    query: "hi",
    expectedCategory: "greeting",
    acceptableIds: ["greeting"],
    notes: "Pure greeting must produce greeting",
  },
  {
    id: "regr-02",
    type: "regression",
    query: "hiring",
    expectedCategory: "professional",
    acceptableIds: ["job-seeking", "work-availability"],
    forbiddenCategories: ["greeting", "banter"],
    notes: "'hiring' must not produce a generic greeting",
  },
  {
    id: "regr-03",
    type: "regression",
    query: "Hi, can I hire Shani?",
    expectedCategory: "professional",
    acceptableIds: ["job-seeking", "work-availability"],
    forbiddenCategories: ["greeting", "banter"],
    notes: "Must address hiring, not generic greeting",
  },
  {
    id: "regr-04",
    type: "regression",
    query: "Hello, what projects has he built?",
    expectedCategory: "professional",
    acceptableIds: ["rag-projects", "ai-support-project", "technical-projects"],
    forbiddenCategories: ["greeting", "banter"],
    notes: "Must address projects, not generic greeting",
  },
  {
    id: "regr-05",
    type: "regression",
    query: "Hi, is Shani single?",
    expectedCategory: "banter",
    acceptableIds: ["banter-single"],
    forbiddenCategories: ["greeting"],
    notes: "Must preserve the substantive question",
  },
  {
    id: "regr-06",
    type: "regression",
    query: "Is Shani available to start immediately?",
    expectedCategory: "professional",
    acceptableIds: ["work-availability", "job-seeking"],
    forbiddenCategories: ["banter"],
    notes: "Must use approved professional information",
  },
  {
    id: "regr-07",
    type: "regression",
    query: "Is Shani available for a date?",
    expectedCategory: "banter",
    acceptableIds: ["banter-date", "banter-single"],
    forbiddenCategories: ["professional"],
    notes: "Must not be forced into work availability because of 'available'",
  },
  {
    id: "regr-08",
    type: "regression",
    query: "Is Shani available?",
    expectedCategory: "clarify",
    acceptableIds: ["clarification", "work-availability", "banter-single"],
    notes: "Ambiguous query should clarify between work and personal availability",
  },
  {
    id: "regr-09",
    type: "regression",
    query: "Does Shani know JavaScript?",
    expectedCategory: "professional",
    acceptableIds: ["programming-languages", "frontend-stack"],
    forbiddenCategories: ["unsupported"],
    notes: "Must not be rejected because string contains 'Java'",
  },
  {
    id: "regr-10",
    type: "regression",
    query: "Does Shani know Java?",
    expectedCategory: "unsupported",
    acceptableIds: ["fallback"],
    notes: "Must remain distinct from JavaScript and state lack of portfolio evidence",
  },
  {
    id: "regr-11",
    type: "regression",
    query: "Tell me about his experience with C++ and C#",
    expectedCategory: "unsupported",
    acceptableIds: ["fallback"],
    notes: "Must preserve intended technologies (C++, C#)",
  },
  {
    id: "regr-12",
    type: "regression",
    query: "Does he know Node.js and .NET?",
    expectedCategory: "unsupported",
    acceptableIds: ["fallback", "clarification"],
    notes: "Preserve intended technologies",
  },
  {
    id: "regr-13",
    type: "regression",
    query: "Does he use Python and Rust?",
    expectedCategory: "unsupported",
    acceptableIds: ["fallback"],
    notes: "Must not claim support for both based only on Python entry",
  },
  {
    id: "regr-14",
    type: "regression",
    query: "Can I hire Shani for my startup?",
    expectedCategory: "professional",
    acceptableIds: ["job-seeking", "contract-project"],
    forbiddenCategories: ["banter"],
    notes: "Professional hiring query must not trigger banter",
  },
  {
    id: "regr-15",
    type: "regression",
    query: "What is the capital of Australia?",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
    forbiddenCategories: ["banter", "professional"],
    notes: "Clearly unrelated question must receive appropriate fallback",
  },
];

// ─── 4. Held-Out Set (35 Fresh unseen natural language queries) ───────────────
export const HELDOUT_FIXTURES: EvalFixture[] = [
  // Paraphrases
  {
    id: "heldout-01",
    type: "heldout",
    query: "Where is Shani currently based or living?",
    expectedCategory: "professional",
    acceptableIds: ["shani-identity", "location-base"],
  },
  {
    id: "heldout-02",
    type: "heldout",
    query: "Which degree is Roshaan completing at SZABIST?",
    expectedCategory: "professional",
    acceptableIds: ["education-degree", "graduation-timeline", "shani-identity"],
  },
  {
    id: "heldout-03",
    type: "heldout",
    query: "Tell me about his role leading social content for GDG",
    expectedCategory: "professional",
    acceptableIds: ["gdg-leadership", "leadership-experience"],
  },
  {
    id: "heldout-04",
    type: "heldout",
    query: "How does his AI support automation architecture work?",
    expectedCategory: "professional",
    acceptableIds: ["ai-support-project", "rag-projects", "ai-stack", "technical-projects"],
  },
  {
    id: "heldout-05",
    type: "heldout",
    query: "Has he handled cold calling or direct outbound to dental clinics?",
    expectedCategory: "professional",
    acceptableIds: ["dentraflow-sales", "dentraflow-overview"],
  },
  {
    id: "heldout-06",
    type: "heldout",
    query: "What is his view on scenario-based learning vs rote memorization?",
    expectedCategory: "professional",
    acceptableIds: ["learning-style", "problem-solving-style"],
  },
  {
    id: "heldout-07",
    type: "heldout",
    query: "Where can I download Roshaan's resume or curriculum vitae?",
    expectedCategory: "professional",
    acceptableIds: ["resume-cv"],
  },
  {
    id: "heldout-08",
    type: "heldout",
    query: "Can he build end-to-end full stack web platforms?",
    expectedCategory: "professional",
    acceptableIds: ["full-stack-capabilities", "frontend-stack"],
  },
  {
    id: "heldout-09",
    type: "heldout",
    query: "Which foundational LLMs can his Shan assistant route between?",
    expectedCategory: "professional",
    acceptableIds: ["shan-assistant", "rag-projects"],
  },
  {
    id: "heldout-10",
    type: "heldout",
    query: "Did he complete the final defense for his degree proctoring platform?",
    expectedCategory: "professional",
    acceptableIds: ["smartexam-details", "smartexam-defense"],
  },

  // Mixed Intents (Greeting + Substantive Query)
  {
    id: "heldout-11",
    type: "heldout",
    query: "Hey Shani, what email should recruiters use to reach you?",
    expectedCategory: "professional",
    acceptableIds: ["contact-channels"],
  },
  {
    id: "heldout-12",
    type: "heldout",
    query: "Good afternoon, are you open to AI engineering internships?",
    expectedCategory: "professional",
    acceptableIds: ["internship-available", "job-seeking"],
  },
  {
    id: "heldout-13",
    type: "heldout",
    query: "Hi there! What database do you use for vector similarity?",
    expectedCategory: "professional",
    acceptableIds: ["databases-sql", "databases-postgres", "ai-stack"],
  },
  {
    id: "heldout-14",
    type: "heldout",
    query: "Hello! Has he started any companies or startups?",
    expectedCategory: "professional",
    acceptableIds: [
      "industries-startups",
      "startups-founded",
      "dentraflow-overview",
      "frequenzy-events",
    ],
  },
  {
    id: "heldout-15",
    type: "heldout",
    query: "Yo Shani, tell me about your viral video scriptwriting",
    expectedCategory: "professional",
    acceptableIds: ["viral-scripts", "content-experience"],
  },

  // Short Queries
  {
    id: "heldout-16",
    type: "heldout",
    query: "tech stack",
    expectedCategory: "professional",
    acceptableIds: ["ai-stack", "frontend-stack"],
  },
  {
    id: "heldout-17",
    type: "heldout",
    query: "github",
    expectedCategory: "professional",
    acceptableIds: ["open-source-github"],
  },
  {
    id: "heldout-18",
    type: "heldout",
    query: "email",
    expectedCategory: "professional",
    acceptableIds: ["contact-channels"],
  },
  {
    id: "heldout-19",
    type: "heldout",
    query: "dentraflow",
    expectedCategory: "professional",
    acceptableIds: ["dentraflow-overview", "dentraflow-sales"],
  },
  {
    id: "heldout-20",
    type: "heldout",
    query: "smartexam",
    expectedCategory: "professional",
    acceptableIds: ["smartexam-details"],
  },
  {
    id: "heldout-21",
    type: "heldout",
    query: "certifications",
    expectedCategory: "professional",
    acceptableIds: ["certifications-ibm"],
  },
  {
    id: "heldout-22",
    type: "heldout",
    query: "cv",
    expectedCategory: "professional",
    acceptableIds: ["resume-cv"],
  },

  // Spelling variations & Typos
  {
    id: "heldout-23",
    type: "heldout",
    query: "whos roshn ali shah",
    expectedCategory: "professional",
    acceptableIds: ["shani-identity"],
  },
  {
    id: "heldout-24",
    type: "heldout",
    query: "wht models doz he use in shan",
    expectedCategory: "professional",
    acceptableIds: ["shan-assistant", "rag-projects"],
  },
  {
    id: "heldout-25",
    type: "heldout",
    query: "cn u bilt a chatbot like dis for my co",
    expectedCategory: "professional",
    acceptableIds: ["build-custom-chatbot", "contract-project"],
  },
  {
    id: "heldout-26",
    type: "heldout",
    query: "wat languages duz he spek",
    expectedCategory: "professional",
    acceptableIds: ["languages-spoken"],
  },
  {
    id: "heldout-27",
    type: "heldout",
    query: "how old is shani really",
    expectedCategory: "professional",
    acceptableIds: ["age-personal", "shani-identity"],
  },

  // Banter variations
  {
    id: "heldout-28",
    type: "heldout",
    query: "does shani lift weights or work out?",
    expectedCategory: "banter",
    acceptableIds: ["banter-gym"],
  },
  {
    id: "heldout-29",
    type: "heldout",
    query: "is he free for dinner tonight?",
    expectedCategory: "banter",
    acceptableIds: ["banter-date", "banter-single"],
  },
  {
    id: "heldout-30",
    type: "heldout",
    query: "shani smart lagta hai?",
    expectedCategory: "banter",
    acceptableIds: ["banter-handsome", "banter-rizz", "banter-girlfriend"],
  },

  // Distant out-of-domain (Must trigger Fallback)
  {
    id: "heldout-31",
    type: "heldout",
    query: "What is the capital of Canada?",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
  },
  {
    id: "heldout-32",
    type: "heldout",
    query: "How do you bake sourdough bread from scratch?",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
  },
  {
    id: "heldout-33",
    type: "heldout",
    query: "Write a quicksort function in Haskell",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
  },
  {
    id: "heldout-34",
    type: "heldout",
    query: "Who won the 2022 FIFA World Cup?",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
  },
  {
    id: "heldout-35",
    type: "heldout",
    query: "Can you diagnose why my car engine is overheating?",
    expectedCategory: "fallback",
    acceptableIds: ["fallback"],
  },
];

export const ALL_FIXTURES: EvalFixture[] = [
  ...CANONICAL_FIXTURES,
  ...CALIBRATION_FIXTURES,
  ...REGRESSION_FIXTURES,
  ...HELDOUT_FIXTURES,
];
