"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { builtinCards, MODS, subjectAccent, SUBJECTS, type ExamDocument, type Flashcard, type Profile, type Subject, type Topic } from "@/lib/data";
import { friendlyError } from "@/lib/errors";
import type { BoardScene } from "@/lib/boards";
import { safePublicHttpUrl } from "@/lib/urls";
import dynamic from "next/dynamic";

const BookViewer = dynamic(() => import("@/components/BookViewer"), { ssr: false, loading: () => <div className="empty">Loading viewer…</div> });
const BoardCanvas = dynamic(() => import("@/components/BoardCanvas"), { ssr: false, loading: () => <div className="empty">Loading board…</div> });
const ShareBoardDialog = dynamic(() => import("@/components/ShareBoardDialog"), { ssr: false });
import { createClient } from "@/lib/supabase/client";

type View = "progress" | "syllabus" | "pyq" | "notes" | "cards" | "board";

type LeaderboardRow = {
  display_name: string;
  overall_pct: number;
  subject_scores: Record<string, number>;
};

const NAV: Array<{ id: View; label: string; icon: string }> = [
  { id: "progress", label: "Progress", icon: "M5 20v-6M12 20V6M19 20v-10" },
  { id: "syllabus", label: "Syllabus", icon: "M5 4h13v16H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h11" },
  { id: "pyq", label: "PYQs", icon: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" },
  { id: "notes", label: "Notes", icon: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" },
  { id: "cards", label: "Cards", icon: "M4 9V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2M4 9h14v11H4z" },
  { id: "board", label: "Board", icon: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" },
];

const CIRC = 339.3;

// `userId` is interpolated into a PostgREST filter expression, which is parsed
// server-side as query syntax rather than as a bound parameter. Restricting it
// to the UUID shape means a malformed id can never alter the filter.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function subjectProgress(topics: Topic[], progress: Record<string, true>, subjectId: string) {
  const rows = topics.filter((topic) => topic.subject_id === subjectId);
  if (!rows.length) return 0;
  const done = rows.filter((topic) => progress[topic.id]).length;
  return Math.round((done / rows.length) * 100);
}

function motivational(done: number, total: number) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  if (!total) return "Ask an admin to add topics for this subject.";
  if (pct === 100) return "Subject complete. Nicely done.";
  if (pct >= 75) return "The finish line is in sight. Keep the pace.";
  if (pct >= 50) return "Past halfway. The hardest part is behind you.";
  if (pct >= 25) return "Momentum is building. One topic at a time.";
  if (done > 0) return "Good start. Every tick counts.";
  return "Start with one topic. That is all today needs.";
}

export default function TrackerApp({ userId, profile }: { userId: string; profile: Profile }) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [subjects, setSubjects] = useState<Subject[]>(SUBJECTS);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [progress, setProgress] = useState<Record<string, true>>({});
  const [exams, setExams] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [docs, setDocs] = useState<ExamDocument[]>([]);
  const [dbCards, setDbCards] = useState<Flashcard[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [active, setActive] = useState("aisc");
  const [view, setView] = useState<View>("progress");
  const [cardFilter, setCardFilter] = useState("all");
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [newQuestion, setNewQuestion] = useState("");
  const [newAnswer, setNewAnswer] = useState("");
  const [newModule, setNewModule] = useState("");
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [previewDoc, setPreviewDoc] = useState<ExamDocument | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "error">("saved");
  const [noteStatus, setNoteStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [notesMode, setNotesMode] = useState<"text" | "board">("text");
  const [shareOpen, setShareOpen] = useState(false);
  const [error, setError] = useState("");
  const noteTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);

  const activeSubject = subjects.find((subject) => subject.id === active) ?? subjects[0];
  const activeTopics = topics.filter((topic) => topic.subject_id === active);
  const groupedTopics = useMemo(() => {
    const groups = new Map<string, Topic[]>();
    for (const topic of activeTopics) {
      groups.set(topic.module, [...(groups.get(topic.module) ?? []), topic]);
    }
    return Array.from(groups.entries());
  }, [activeTopics]);

  const done = activeTopics.filter((topic) => progress[topic.id]).length;
  const total = activeTopics.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const nextTopic = activeTopics.find((topic) => !progress[topic.id]);

  const allCards = useMemo(() => [...builtinCards(active), ...dbCards.filter((card) => card.subject_id === active)], [active, dbCards]);
  const moduleKey = (module: string) => {
    const value = (module ?? "").trim();
    const match = /^Module\s+(\d+)$/i.exec(value);
    if (active === "aisc" && match) {
      const n = Number(match[1]);
      const mod = MODS.find(([id]) => Number(id.replace(/^m/i, "")) === n);
      if (mod) return mod[0];
    }
    return value;
  };
  const moduleTabs = useMemo(() => {
    const tabs: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    const push = (id: string, label: string) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      tabs.push({ id, label });
    };
    for (const card of allCards) {
      const value = (card.module ?? "").trim();
      if (!value) continue;
      const key = moduleKey(value);
      if (!key) continue;
      push(key, MODS.find(([id]) => id === key)?.[1] ?? key);
    }
    return tabs;
  }, [allCards, active]);
  const visibleCards = useMemo(() => {
    if (cardFilter === "all") return allCards;
    if (cardFilter === "mine") return allCards.filter((card) => card.source === "mine");
    const wanted = moduleTabs.find((tab) => tab.id === cardFilter)?.id ?? cardFilter;
    return allCards.filter((card) => moduleKey(card.module) === wanted);
  }, [allCards, cardFilter, moduleTabs]);
  const safeCardIndex = Math.min(cardIndex, Math.max(visibleCards.length - 1, 0));
  const currentCard = visibleCards[safeCardIndex];

  useEffect(() => {
    setCardIndex(0);
    setCardFlipped(false);
    setCardFilter("all");
  }, [active]);

  async function refreshLeaderboard() {
    const { data, error } = await supabase.rpc("get_leaderboard");
    if (!error) setLeaderboard((data ?? []) as LeaderboardRow[]);
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const [subjectsRes, topicsRes, progressRes, examsRes, notesRes, docsRes, cardsRes] = await Promise.all([
          supabase.from("subjects").select("*").order("sort_order"),
          supabase.from("topics").select("*").order("sort_order").order("created_at"),
          supabase.from("user_progress").select("topic_id, done").eq("user_id", userId).eq("done", true),
          supabase.from("exam_dates").select("subject_id, exam_date").eq("user_id", userId),
          supabase.from("notes").select("subject_id, body").eq("user_id", userId),
          supabase.from("documents").select("*").eq("is_active", true).order("sort_order"),
          supabase.from("flashcards").select("*").or(`owner_id.is.null,owner_id.eq.${UUID_PATTERN.test(userId) ? userId : "00000000-0000-0000-0000-000000000000"}`).order("created_at"),
        ]);

        const firstError = subjectsRes.error || topicsRes.error || progressRes.error || examsRes.error || notesRes.error || docsRes.error || cardsRes.error;
        if (firstError) throw firstError;
        if (cancelled) return;

        setSubjects((subjectsRes.data as Subject[] | null)?.length ? (subjectsRes.data as Subject[]) : SUBJECTS);
        setTopics((topicsRes.data ?? []) as Topic[]);
        setProgress(Object.fromEntries((progressRes.data ?? []).map((row: { topic_id: string }) => [row.topic_id, true])));
        setExams(Object.fromEntries((examsRes.data ?? []).map((row: { subject_id: string; exam_date: string }) => [row.subject_id, row.exam_date])));
        setNotes(Object.fromEntries((notesRes.data ?? []).map((row: { subject_id: string; body: string }) => [row.subject_id, row.body])));
        setDocs((docsRes.data ?? []) as ExamDocument[]);
        setDbCards(
          ((cardsRes.data ?? []) as Array<Omit<Flashcard, "source"> & { owner_id: string | null }>).map((card) => ({
            ...card,
            source: card.owner_id === userId ? "mine" : "global",
          }))
        );
        await refreshLeaderboard();
      } catch (err) {
        setError(friendlyError(err, "Could not load the tracker. Check Supabase setup."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showToast(message: string) {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }

  const loadBoardScene = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from("boards")
      .select("scene")
      .eq("user_id", userId)
      .eq("subject_id", active)
      .maybeSingle();
    if (loadError) throw loadError;
    return (data?.scene ?? null) as BoardScene | null;
  }, [supabase, userId, active]);

  const saveBoardScene = useCallback(
    async (scene: BoardScene) => {
      const { error: saveError } = await supabase.from("boards").upsert(
        { user_id: userId, subject_id: active, scene, updated_at: new Date().toISOString() },
        { onConflict: "user_id,subject_id" },
      );
      if (saveError) throw saveError;
    },
    [supabase, userId, active],
  );

  async function toggleTopic(topic: Topic) {
    const next = !progress[topic.id];
    setSaveStatus("saving");
    setProgress((previous) => {
      const copy = { ...previous };
      if (next) copy[topic.id] = true;
      else delete copy[topic.id];
      return copy;
    });

    const { error } = next
      ? await supabase.from("user_progress").upsert({ user_id: userId, topic_id: topic.id, done: true, updated_at: new Date().toISOString() })
      : await supabase.from("user_progress").delete().eq("user_id", userId).eq("topic_id", topic.id);

    if (error) {
      setProgress((previous) => {
        const copy = { ...previous };
        if (next) delete copy[topic.id];
        else copy[topic.id] = true;
        return copy;
      });
      setSaveStatus("error");
      showToast("Could not save progress. Please try again.");
    } else {
      setSaveStatus("saved");
      refreshLeaderboard();
    }
  }

  async function resetSubject() {
    if (!resetArmed) {
      setResetArmed(true);
      window.setTimeout(() => setResetArmed(false), 3000);
      return;
    }
    const ids = activeTopics.map((topic) => topic.id);
    setSaveStatus("saving");
    const { error } = ids.length
      ? await supabase.from("user_progress").delete().eq("user_id", userId).in("topic_id", ids)
      : { error: null };
    if (error) {
      setSaveStatus("error");
      showToast("Could not reset progress");
      return;
    }
    setProgress((prev) => {
      const copy = { ...prev };
      ids.forEach((id) => delete copy[id]);
      return copy;
    });
    setResetArmed(false);
    setSaveStatus("saved");
    showToast("Subject progress reset");
    refreshLeaderboard();
  }

  async function setExamDate(value: string) {
    const previous = exams[active] ?? "";
    setExams((prev) => ({ ...prev, [active]: value }));
    const { error } = value
      ? await supabase.from("exam_dates").upsert({ user_id: userId, subject_id: active, exam_date: value })
      : await supabase.from("exam_dates").delete().eq("user_id", userId).eq("subject_id", active);
    if (error) {
      setExams((prev) => ({ ...prev, [active]: previous }));
      showToast("Could not save the exam date. Try again.");
      return;
    }
    showToast(value ? "Exam date saved" : "Exam date cleared");
  }

  function queueNoteSave(subjectId: string, body: string) {
    setNotes((prev) => ({ ...prev, [subjectId]: body }));
    setNoteStatus("saving");
    if (noteTimer.current) window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(async () => {
      const { error } = await supabase.from("notes").upsert({ user_id: userId, subject_id: subjectId, body, updated_at: new Date().toISOString() });
      if (error) {
        setNoteStatus("error");
        showToast("Notes could not be saved. Check your connection and try again.");
      } else {
        setNoteStatus("saved");
      }
    }, 350);
  }

  async function saveName() {
    const name = displayName.trim().slice(0, 30);
    const { error } = await supabase.from("profiles").update({ display_name: name }).eq("id", userId);
    if (error) return showToast(friendlyError(error));
    showToast(name ? "Leaderboard name saved" : "Leaderboard name cleared");
    refreshLeaderboard();
  }

  async function addCard() {
    const question = newQuestion.trim();
    const answer = newAnswer.trim();
    if (!question || !answer) {
      showToast("Add a question and an answer before saving the card.");
      return;
    }
    const { data, error } = await supabase
      .from("flashcards")
      .insert({ subject_id: active, module: newModule, question: question.slice(0, 220), answer: answer.slice(0, 360), owner_id: userId })
      .select()
      .single();
    if (error) return showToast(friendlyError(error));
    setDbCards((prev) => [...prev, { ...(data as Flashcard), source: "mine" }]);
    setNewQuestion("");
    setNewAnswer("");
    setCardFilter("mine");
    showToast("Card added");
  }

  async function deleteCard(card: Flashcard) {
    if (card.source === "builtin") return showToast("Built-in cards cannot be deleted");
    if (card.owner_id !== userId) return showToast("Only admins manage global cards");
    const { error } = await supabase.from("flashcards").delete().eq("id", card.id);
    if (error) return showToast(friendlyError(error));
    setDbCards((prev) => prev.filter((row) => row.id !== card.id));
    setCardIndex(0);
    showToast("Card deleted");
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const examLeft = (() => {
    const value = exams[active];
    if (!value) return "";
    const diff = Math.ceil((new Date(`${value}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
    if (diff > 1) return `${diff} days to go`;
    if (diff === 1) return "Tomorrow. You have got this.";
    if (diff === 0) return "Today. Good luck!";
    return "Exam date passed";
  })();

  if (loading) {
    return <main className="wrap"><div className="panel">Loading your tracker…</div></main>;
  }

  const staff = profile.role === "admin" || profile.role === "moderator";

  return (
    <main className="wrap app-grid">
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} aria-label="Tracker navigation">
        <div className="sidebar-bar">
          <Link className="brand brand-link" href="/" aria-label="Uncooked home" onClick={() => setMobileOpen(false)}><img className="brand-icon" src="/brand/uncooked-icon-dark.png" alt="Uncooked" width="58" height="58" /><span className="brand-copy"><b>Uncooked</b><span>From cooked to booked.<br />By Bylance Technologies</span></span></Link>
          <button className="menu-toggle" type="button" aria-label={mobileOpen ? "Close menu" : "Open menu"} aria-expanded={mobileOpen} aria-controls="tracker-menu" onClick={() => setMobileOpen((value) => !value)}><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{mobileOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}</svg></button>
        </div>
        <nav className="sidebar-nav" id="tracker-menu" aria-label="Tracker sections">
          {NAV.map((item) => (
            <button key={item.id} className="nav-button" aria-current={view === item.id ? "page" : "false"} onClick={() => { setView(item.id); setMobileOpen(false); }}>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={item.icon} /></svg>
              <span>{item.label}</span>
            </button>
          ))}
          <Link className="nav-button" href="/settings/security" onClick={() => setMobileOpen(false)}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7z"/><path d="M9.5 12l2 2 3.5-4"/></svg><span>Security</span></Link>
          {staff && <Link className="nav-button" href="/admin" onClick={() => setMobileOpen(false)}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19V5M4 7l8-3 8 3M4 11l8-3 8 3M4 15l8-3 8 3"/></svg><span>Admin</span></Link>}
          <button className="nav-button" onClick={signOut}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 17l5-5-5-5M15 12H3M21 3v18"/></svg><span>Sign out</span></button>
        </nav>
      </aside>

      <section className="main-stack">
        {error && <div className="panel message-panel"><strong>Couldn’t load your tracker</strong><p className="muted">{error}</p><button className="button" onClick={() => window.location.reload()}>Try again</button></div>}
        <div className="tabs" role="tablist" aria-label="Subjects">
          {subjects.map((subject) => (
            <button key={subject.id} className="tab" role="tab" aria-selected={subject.id === active} onClick={() => setActive(subject.id)}>
              <span>{subject.short_name}</span><small>{subjectProgress(topics, progress, subject.id)}%</small>
            </button>
          ))}
        </div>

        {view === "progress" && (
          <>
            <section className="hero" style={{ "--hero1": "var(--hero1)", "--hero2": "var(--hero2)" } as React.CSSProperties}>
              <div className="ring" role="img" aria-label={`Progress ${pct}%`}>
                <svg width="132" height="132" viewBox="0 0 128 128" aria-hidden="true">
                  <circle cx="64" cy="64" r="54" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="12" />
                  <circle cx="64" cy="64" r="54" fill="none" stroke="#F6DDAE" strokeWidth="12" strokeLinecap="round" strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - pct / 100)} />
                </svg>
                <div className="pct">{pct}%</div>
              </div>
              <div>
                <p className="context-label">{activeSubject.name}</p>
                <h1>Your syllabus tracker</h1>
                <p>{motivational(done, total)}</p>
                <div className="stats"><span className="chip">{done} / {total} topics</span><span className="chip">{total - done} to go</span></div>
              </div>
            </section>

            <section className="next"><b>Next up</b><span>{nextTopic ? nextTopic.title : "Nothing left here. Revise or move to another subject."}</span></section>
            <div className={`save-pill save-pill-${saveStatus}`} role="status" aria-live="polite"><span aria-hidden="true" />{saveStatus === "saving" ? "Saving progress…" : saveStatus === "error" ? "Progress could not be saved — check your connection and try again" : "Progress saved to your account"}</div>
            <section className="panel">
              <label className="exam-row"><span>Exam date</span><input type="date" value={exams[active] ?? ""} onChange={(event) => setExamDate(event.target.value)} />{examLeft && <strong>{examLeft}</strong>}</label>
            </section>

            {groupedTopics.map(([moduleName, moduleTopics], groupIndex) => {
              const moduleDone = moduleTopics.filter((topic) => progress[topic.id]).length;
              const modulePct = Math.round((moduleDone / moduleTopics.length) * 100);
              return (
                <details className="day" key={moduleName} open={groupIndex === 0} style={{ "--accent": subjectAccent(activeSubject) } as React.CSSProperties}>
                  <summary>
                    <span className="day-num">{groupIndex + 1}</span>
                    <span><h3>{moduleName}</h3><small>{moduleTopics.length} topics</small><div className="bar"><i style={{ width: `${modulePct}%` }} /></div></span>
                    <span className="count">{moduleDone === moduleTopics.length ? "Done" : `${moduleDone}/${moduleTopics.length}`}</span>
                  </summary>
                  <div className="topic-body">
                    {moduleTopics.map((topic) => (
                      <div className="topic-row" key={topic.id}>
                        <button type="button" className="topic-toggle" aria-pressed={Boolean(progress[topic.id])} onClick={() => toggleTopic(topic)}>
                          <span className="checkbox" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg></span>
                          <span>{topic.title}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              );
            })}
            <section className="panel">
              <p className="muted">Topics are managed by an admin. Ask them to add anything missing from your syllabus.</p>
              <div className="exam-row"><span className="muted">Progress syncs to your account.</span><button className="button danger" onClick={resetSubject}>{resetArmed ? "Tap again to reset" : "Reset this subject"}</button></div>
            </section>
          </>
        )}

        {view === "syllabus" && <DocumentView subject={active} docs={docs.filter((doc) => doc.kind === "syllabus")} empty="No syllabus documents yet. An admin can add one from the admin panel." onPreview={setPreviewDoc} />}
        {view === "pyq" && <DocumentView subject={active} docs={docs.filter((doc) => doc.kind === "pyq")} empty="No previous-year papers yet. An admin can add one from the admin panel." onPreview={setPreviewDoc} />}

        {view === "notes" && (
          <section className="panel">
            <div><h2>Notes</h2><p className="muted">{activeSubject.name} · {notesMode === "board" ? "draw, drop photos and attach links" : "saves as you type"}</p></div>
            <div className="tabs" role="group" aria-label="Notes or board">
              <button className="tab" aria-pressed={notesMode === "text"} onClick={() => setNotesMode("text")}>Text</button>
              <button className="tab" aria-pressed={notesMode === "board"} onClick={() => setNotesMode("board")}>Board</button>
            </div>
            {notesMode === "text" ? (
              <>
                <textarea className="nt" value={notes[active] ?? ""} onChange={(event) => queueNoteSave(active, event.target.value)} aria-label={`Notes for ${activeSubject.name}`} />
                <p className="tiny muted note-status" role="status" aria-live="polite">
                  {noteStatus === "saving" ? "Saving notes…" : noteStatus === "error" ? "Notes could not be saved. Try again." : noteStatus === "saved" ? "Notes saved to your account." : "Notes save automatically to your account."}
                </p>
              </>
            ) : (
              <>
                <BoardCanvas
                  boardKey={`${userId}:${active}`}
                  loadScene={loadBoardScene}
                  saveScene={saveBoardScene}
                  actions={<button className="button ghost" type="button" onClick={() => setShareOpen(true)}>Share board</button>}
                />
                {shareOpen && (
                  <ShareBoardDialog
                    supabase={supabase}
                    ownerId={userId}
                    subjectId={active}
                    onClose={() => setShareOpen(false)}
                    onToast={showToast}
                  />
                )}
              </>
            )}
          </section>
        )}

        {view === "cards" && (
          <section className="main-stack">
            <section className="panel"><h2>Flashcards</h2><p className="muted">{activeSubject.name} · {visibleCards.length} cards · tap to flip</p></section>
            <div className="tabs" role="group" aria-label="Filter cards"><button className="tab" aria-selected={cardFilter === "all"} onClick={() => { setCardFilter("all"); setCardIndex(0); }}>All <small>{allCards.length}</small></button><button className="tab" aria-selected={cardFilter === "mine"} onClick={() => { setCardFilter("mine"); setCardIndex(0); }}>My cards <small>{allCards.filter((card) => card.source === "mine").length}</small></button>{moduleTabs.map((tab) => <button key={tab.id} className="tab" aria-selected={cardFilter === tab.id} onClick={() => { setCardFilter(tab.id); setCardIndex(0); }}>{tab.label} <small>{allCards.filter((card) => moduleKey(card.module) === tab.id).length}</small></button>)}</div>
            {currentCard ? (
              <>
                <button className="flashcard" aria-pressed={cardFlipped} onClick={() => setCardFlipped((value) => !value)}><span className="flashcard-inner"><span className="flash-side flash-front"><span className="context-label">{currentCard.module ? MODS.find(([id]) => id === moduleKey(currentCard.module))?.[1] ?? moduleKey(currentCard.module) : "Card"}</span><span>{currentCard.question}</span></span><span className="flash-side flash-back">{currentCard.answer}</span></span></button>
                <div className="flash-actions"><button className="button" onClick={() => { setCardIndex((i) => (i - 1 + visibleCards.length) % visibleCards.length); setCardFlipped(false); }}>Previous</button><span>{safeCardIndex + 1} / {visibleCards.length}</span><button className="button" onClick={() => { setCardIndex((i) => (i + 1) % visibleCards.length); setCardFlipped(false); }}>Next</button>{currentCard.source !== "builtin" && <button className="button danger" onClick={() => deleteCard(currentCard)}>Delete</button>}</div>
              </>
            ) : <div className="empty">No cards here yet. Add your own below.</div>}
            <section className="panel"><h2>Create your own card</h2><input value={newQuestion} onChange={(event) => setNewQuestion(event.target.value)} maxLength={220} aria-label="Question" /><input value={newAnswer} onChange={(event) => setNewAnswer(event.target.value)} onKeyDown={(event) => event.key === "Enter" && addCard()} maxLength={360} aria-label="Answer" />{active === "aisc" && <select value={newModule} onChange={(event) => setNewModule(event.target.value)} aria-label="Module"><option value="">No module</option>{MODS.map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select>}<button className="button primary" onClick={addCard}>Add card</button></section>
          </section>
        )}

        {view === "board" && (
          <section className="panel">
            <div><h2>Leaderboard</h2><p className="muted">Overall is the average across your five subjects. Add your name to appear.</p></div>
            <div className="inline-add"><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} onKeyDown={(event) => event.key === "Enter" && saveName()} maxLength={30} aria-label="Your name" /><button className="button primary" onClick={saveName}>{displayName.trim() ? "Update name" : "Join"}</button></div>
            <div className="leaderboard">{leaderboard.map((row, index) => { const me = row.display_name === displayName.trim(); return <div className={`leader-row${me ? " me" : ""}`} key={`${row.display_name}-${index}`}><span className={`rank${index < 3 ? " top" : ""}`}>{index + 1}</span><span><b>{row.display_name}{me ? " (you)" : ""}</b><span className="mini-bars">{SUBJECTS.map((subject) => <span key={subject.id} title={`${subject.name}: ${row.subject_scores?.[subject.id] ?? 0}%`}><span>{subject.short_name.slice(0, 2).toUpperCase()}</span><i><u style={{ width: `${row.subject_scores?.[subject.id] ?? 0}%` }} /></i></span>)}</span></span><strong className="display">{row.overall_pct}%</strong></div>; })}{!leaderboard.length && <div className="empty">No one is on the board yet. Add your name above.</div>}</div>
          </section>
        )}
      </section>
      {toast && <div className="toast" role="status">{toast}</div>}
      {previewDoc && <DocumentPreview doc={previewDoc} onClose={() => setPreviewDoc(null)} />}
    </main>
  );
}

function DocumentView({ subject, docs, empty, onPreview }: { subject: string; docs: ExamDocument[]; empty: string; onPreview: (doc: ExamDocument) => void }) {
  const filtered = docs.filter((doc) => doc.subject_id === subject);
  if (!filtered.length) return <section className="panel"><div className="empty">{empty}</div></section>;
  return <section className="panel"><h2>{subject === "aisc" ? "AI & Soft Computing" : "Subject documents"}</h2><div className="docs">{filtered.map((doc) => <button className="doc-card" key={doc.id} onClick={() => onPreview(doc)}><div><span className="badge">{doc.kind.toUpperCase()}</span><strong>{doc.title}</strong><span className="muted tiny">{doc.meta}</span></div></button>)}</div></section>;
}

function DocumentPreview({ doc, onClose }: { doc: ExamDocument; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);

    // Keep the page behind the preview from scrolling on touch devices.
    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      body.style.overflow = previousOverflow;
    };
  }, [doc.id]);

  const safeUrl = safePublicHttpUrl(doc.url);
  if (!safeUrl) {
    return (
      <div className="auth-shell preview-shell" onClick={onClose}>
        <section className="auth-card preview-card" role="dialog" aria-modal="true" aria-labelledby="doc-blocked-title" onClick={(event) => event.stopPropagation()}>
          <h2 id="doc-blocked-title">Document link blocked</h2>
          <p className="muted">This document has an unsafe or private URL. Ask an admin to update it.</p>
          <button ref={closeRef} className="button primary wide" onClick={onClose}>Close</button>
        </section>
      </div>
    );
  }

  const image = /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(safeUrl.pathname);
  const isPdf = safeUrl.pathname.toLowerCase().endsWith(".pdf");
  return (
    <div className="auth-shell preview-shell" onClick={onClose}>
      <section className="auth-card preview-card" role="dialog" aria-modal="true" aria-labelledby="doc-preview-title" onClick={(event) => event.stopPropagation()}>
        <div className="admin-header preview-header"><div><p className="context-label">{doc.kind === "pyq" ? "Previous year paper" : "Syllabus"}</p><h2 id="doc-preview-title">{doc.title}</h2><p className="muted tiny">{doc.meta}</p></div><div className="row-actions"><a className="button" href={safeUrl.toString()} target="_blank" rel="noreferrer">Open original</a><button ref={closeRef} className="button icon-button" onClick={onClose} aria-label="Close preview">×</button></div></div>
        <div className="empty preview-body">{image ? <img src={safeUrl.toString()} alt={doc.title} /> : isPdf ? <BookViewer url={safeUrl.toString()} /> : <iframe src={safeUrl.toString()} title={doc.title} />}</div>
      </section>
    </div>
  );
}
