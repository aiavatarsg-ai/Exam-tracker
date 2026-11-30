import builtin from "./builtin-aisc.json";

export type Subject = {
  id: string;
  name: string;
  short_name: string;
  accent: number;
  sort_order: number;
};

export type Topic = {
  id: string;
  subject_id: string;
  module: string;
  title: string;
  sort_order: number;
  is_builtin: boolean;
};

export type Profile = {
  id: string;
  display_name: string;
  role: "student" | "moderator" | "admin";
  leaderboard_visible: boolean;
  created_at: string;
};

export type ExamDocument = {
  id: string;
  subject_id: string;
  kind: "syllabus" | "pyq";
  title: string;
  meta: string;
  url: string;
  sort_order: number;
  is_active: boolean;
};

export type Flashcard = {
  id: string;
  subject_id: string;
  module: string;
  question: string;
  answer: string;
  owner_id: string | null;
  source: "builtin" | "global" | "mine";
};

export const SUBJECTS: Subject[] = [
  { id: "aisc", name: "AI & Soft Computing", short_name: "AI & SC", accent: 3, sort_order: 10 },
  { id: "dbs", name: "Database Systems", short_name: "Database", accent: 4, sort_order: 20 },
  { id: "dwm", name: "Data Warehouse & Mining", short_name: "DWM", accent: 5, sort_order: 30 },
  { id: "se", name: "Software Engineering", short_name: "Software Eng.", accent: 1, sort_order: 40 },
  { id: "cn", name: "Computer Network", short_name: "Networks", accent: 2, sort_order: 50 },
];

export const MODS = builtin.MODS as Array<[string, string, string]>;
export const BUILT_AISC_CARDS = builtin.BUILT as unknown as Record<string, Array<[string, string]>>;

export function builtinCards(subjectId: string): Flashcard[] {
  if (subjectId !== "aisc") return [];
  return MODS.flatMap(([module]) =>
    (BUILT_AISC_CARDS[module] ?? []).map(([question, answer], index) => ({
      id: `builtin-${module}-${index}`,
      subject_id: "aisc",
      module,
      question,
      answer,
      owner_id: null,
      source: "builtin" as const,
    }))
  );
}

export const SUBJECT_ACCENT: Record<number, string> = {
  1: "var(--c1)",
  2: "var(--c2)",
  3: "var(--c3)",
  4: "var(--c4)",
  5: "var(--c5)",
};

export function subjectAccent(subject: Subject) {
  return SUBJECT_ACCENT[subject.accent] ?? "var(--c3)";
}
