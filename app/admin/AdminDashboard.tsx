"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { friendlyError } from "@/lib/errors";
import { safePublicHttpUrl } from "@/lib/urls";
import { sanitizeUploadFilename, validateExamDocumentUpload } from "@/lib/upload";
import { SUBJECTS, type ExamDocument, type Profile, type Subject, type Topic } from "@/lib/data";
import { createClient } from "@/lib/supabase/client";

type GlobalCard = {
  id: string;
  subject_id: string;
  module: string;
  question: string;
  answer: string;
  created_at: string;
};

type AnalyticsUser = {
  profile: Profile;
  overall: number;
  subjects: Record<string, number>;
};

export default function AdminDashboard({ profile }: { profile: Profile }) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const isAdmin = profile.role === "admin";
  const [tab, setTab] = useState<"overview" | "users" | "analytics" | "content">("overview");
  const [users, setUsers] = useState<Profile[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [documents, setDocuments] = useState<ExamDocument[]>([]);
  const [globalCards, setGlobalCards] = useState<GlobalCard[]>([]);
  const [progressRows, setProgressRows] = useState<Array<{ user_id: string; topic_id: string }>>([]);
  const adminCount = users.filter((user) => user.role === "admin").length;
  const [subjectFilter, setSubjectFilter] = useState("aisc");
  const [topicQuery, setTopicQuery] = useState("");
  const [newModule, setNewModule] = useState("My topics");
  const [newTopic, setNewTopic] = useState("");
  const [docListFilter, setDocListFilter] = useState<"all" | "syllabus" | "pyq">("all");
  const [urlKind, setUrlKind] = useState<"syllabus" | "pyq">("pyq");
  const [docTitle, setDocTitle] = useState("");
  const [docMeta, setDocMeta] = useState("");
  const [docUrl, setDocUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [cardSubject, setCardSubject] = useState("aisc");
  const [cardModule, setCardModule] = useState("");
  const [cardQuestion, setCardQuestion] = useState("");
  const [cardAnswer, setCardAnswer] = useState("");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const toastTimer = useRef<number | null>(null);

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      const [usersRes, topicsRes, docsRes, cardsRes, progressRes] = await Promise.all([
        supabase.from("profiles").select("*").order("created_at", { ascending: false }),
        supabase.from("topics").select("*").order("subject_id").order("sort_order").order("created_at"),
        supabase.from("documents").select("*").order("subject_id").order("kind").order("sort_order"),
        supabase.from("flashcards").select("id, subject_id, module, question, answer, created_at").is("owner_id", null).order("created_at", { ascending: false }),
        supabase.from("user_progress").select("user_id, topic_id").eq("done", true),
      ]);
      const firstError = usersRes.error || topicsRes.error || docsRes.error || cardsRes.error || progressRes.error;
      if (firstError) throw firstError;
      setUsers((usersRes.data ?? []) as Profile[]);
      setTopics((topicsRes.data ?? []) as Topic[]);
      setDocuments((docsRes.data ?? []) as ExamDocument[]);
      setGlobalCards((cardsRes.data ?? []) as GlobalCard[]);
      setProgressRows((progressRes.data ?? []) as Array<{ user_id: string; topic_id: string }>);
    } catch (err) {
      setError(friendlyError(err, "Could not load admin data. Check RLS policies."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadAll(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const analytics = useMemo<AnalyticsUser[]>(() => {
    const byUser = new Map<string, Set<string>>();
    progressRows.forEach((row) => {
      const set = byUser.get(row.user_id) ?? new Set<string>();
      set.add(row.topic_id);
      byUser.set(row.user_id, set);
    });
    return users.map((user) => {
      const done = byUser.get(user.id) ?? new Set<string>();
      const subjects = Object.fromEntries(SUBJECTS.map((subject) => {
        const subjectTopics = topics.filter((topic) => topic.subject_id === subject.id);
        const count = subjectTopics.filter((topic) => done.has(topic.id)).length;
        return [subject.id, subjectTopics.length ? Math.round((count / subjectTopics.length) * 100) : 0];
      }));
      const overall = Math.round(SUBJECTS.reduce((sum, subject) => sum + (subjects[subject.id] ?? 0), 0) / SUBJECTS.length);
      return { profile: user, overall, subjects };
    });
  }, [progressRows, topics, users]);

  const overview = useMemo(() => {
    const count = (role: Profile["role"]) => users.filter((user) => user.role === role).length;
    const hidden = users.filter((user) => !user.leaderboard_visible).length;
    const avg = analytics.length ? Math.round(analytics.reduce((sum, row) => sum + row.overall, 0) / analytics.length) : 0;
    return { total: users.length, admins: count("admin"), moderators: count("moderator"), students: count("student"), hidden, avg };
  }, [analytics, users]);

  const subjectAverages = useMemo(() => Object.fromEntries(SUBJECTS.map((subject) => [subject.id, analytics.length ? Math.round(analytics.reduce((sum, row) => sum + (row.subjects[subject.id] ?? 0), 0) / analytics.length) : 0])), [analytics]);
  const distribution = useMemo(() => [
    { label: "0–24%", count: analytics.filter((row) => row.overall < 25).length },
    { label: "25–49%", count: analytics.filter((row) => row.overall >= 25 && row.overall < 50).length },
    { label: "50–74%", count: analytics.filter((row) => row.overall >= 50 && row.overall < 75).length },
    { label: "75–100%", count: analytics.filter((row) => row.overall >= 75).length },
  ], [analytics]);

  const filteredTopics = useMemo(() => topics.filter((topic) => topic.subject_id === subjectFilter && (!topicQuery.trim() || topic.title.toLowerCase().includes(topicQuery.toLowerCase()))), [subjectFilter, topicQuery, topics]);
  const subjectDocuments = documents.filter((doc) => doc.subject_id === subjectFilter);
  const visibleDocuments = subjectDocuments.filter((doc) => docListFilter === "all" || doc.kind === docListFilter);
  const documentCounts = useMemo(() => ({
    all: subjectDocuments.length,
    syllabus: subjectDocuments.filter((doc) => doc.kind === "syllabus").length,
    pyq: subjectDocuments.filter((doc) => doc.kind === "pyq").length,
  }), [subjectDocuments]);
  const visibleCards = globalCards.filter((card) => card.subject_id === cardSubject);

  function showToast(message: string) {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }

  async function updateRole(user: Profile, role: Profile["role"]) {
    if (!isAdmin) return showToast("Only admins can manage roles");
    if (user.id === profile.id) return showToast("You cannot change your own role");
    if (role === "admin" && user.role !== "admin" && adminCount >= 2) return showToast("Only two admin accounts can exist");
    const { error } = await supabase.from("profiles").update({ role }).eq("id", user.id);
    if (error) return showToast(friendlyError(error));
    setUsers((prev) => prev.map((row) => row.id === user.id ? { ...row, role } : row));
    showToast(`Role updated to ${role}`);
  }

  async function toggleVisibility(user: Profile) {
    const next = !user.leaderboard_visible;
    const { error } = await supabase.from("profiles").update({ leaderboard_visible: next }).eq("id", user.id);
    if (error) return showToast(friendlyError(error));
    setUsers((prev) => prev.map((row) => row.id === user.id ? { ...row, leaderboard_visible: next } : row));
    showToast(next ? "Leaderboard entry restored" : "Hidden from leaderboard");
  }

  async function clearName(user: Profile) {
    const { error } = await supabase.from("profiles").update({ display_name: "" }).eq("id", user.id);
    if (error) return showToast(friendlyError(error));
    setUsers((prev) => prev.map((row) => row.id === user.id ? { ...row, display_name: "" } : row));
    showToast("Leaderboard name cleared");
  }

  async function addTopic() {
    if (!isAdmin) return showToast("Only admins can edit content");
    if (!newTopic.trim()) return showToast("Enter a topic title before adding it.");
    const { data, error } = await supabase.from("topics").insert({ subject_id: subjectFilter, module: (newModule.trim() || "My topics").slice(0, 60), title: newTopic.trim().slice(0, 180), sort_order: 100000, is_builtin: false }).select().single();
    if (error) return showToast(friendlyError(error));
    setTopics((prev) => [...prev, data as Topic]);
    setNewTopic("");
    showToast("Topic added");
  }

  async function deleteTopic(topic: Topic) {
    if (!isAdmin) return showToast("Only admins can edit content");
    const { error } = await supabase.from("topics").delete().eq("id", topic.id);
    if (error) return showToast(friendlyError(error));
    setTopics((prev) => prev.filter((row) => row.id !== topic.id));
    setProgressRows((prev) => prev.filter((row) => row.topic_id !== topic.id));
    showToast("Topic removed");
  }

  async function addDocumentsFromFiles(files: FileList | null, kind: "syllabus" | "pyq") {
    if (!isAdmin) return showToast("Only admins can edit content");
    if (!files?.length) return showToast("Choose at least one PDF, image, or WebP file to upload.");
    const uploadFiles = Array.from(files);
    const validationError = await validateExamDocumentUpload(uploadFiles);
    if (validationError) return showToast(validationError);
    setUploading(true);
    let added = 0;

    for (const file of uploadFiles) {
      const safeName = sanitizeUploadFilename(file.name);
      const path = `${subjectFilter}/${kind}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
      const { error: uploadError } = await supabase.storage.from("exam-docs").upload(path, file, {
        cacheControl: "3600",
        contentType: file.type || undefined,
        upsert: false,
      });
      if (uploadError) {
        showToast(friendlyError(uploadError));
        continue;
      }

      const { data } = supabase.storage.from("exam-docs").getPublicUrl(path);
      const title = docTitle.trim() || file.name.replace(/\.[^.]+$/, "");
      const { data: inserted, error: insertError } = await supabase.from("documents").insert({
        subject_id: subjectFilter,
        kind,
        title: title.slice(0, 140),
        meta: docMeta.trim().slice(0, 180) || (kind === "pyq" ? "Uploaded previous-year paper" : "Uploaded syllabus"),
        url: data.publicUrl,
        sort_order: 100000 + added,
        is_active: true,
      }).select().single();
      if (insertError) {
        showToast(friendlyError(insertError));
        continue;
      }
      setDocuments((prev) => [...prev, inserted as ExamDocument]);
      added += 1;
    }

    setDocTitle("");
    setDocMeta("");
    setUploading(false);
    if (added) showToast(`${added} document${added === 1 ? "" : "s"} uploaded`);
  }

  async function addDocument() {
    if (!isAdmin) return showToast("Only admins can edit content");
    if (!docTitle.trim() || !docUrl.trim()) return showToast("Enter a title and a public URL before adding the document.");
    const safeUrl = safePublicHttpUrl(docUrl);
    if (!safeUrl) return showToast("Enter a valid public http(s) URL. Private/local addresses are blocked.");
    const { data, error } = await supabase.from("documents").insert({ subject_id: subjectFilter, kind: urlKind, title: docTitle.trim().slice(0, 140), meta: docMeta.trim().slice(0, 180), url: safeUrl.toString(), sort_order: 100000, is_active: true }).select().single();
    if (error) return showToast(friendlyError(error));
    setDocuments((prev) => [...prev, data as ExamDocument]);
    setDocTitle(""); setDocMeta(""); setDocUrl("");
    showToast("Document added");
  }

  async function toggleDocumentKind(doc: ExamDocument) {
    if (!isAdmin) return showToast("Only admins can edit content");
    const nextKind = doc.kind === "syllabus" ? "pyq" : "syllabus";
    const { error } = await supabase.from("documents").update({ kind: nextKind }).eq("id", doc.id);
    if (error) return showToast(friendlyError(error));
    setDocuments((prev) => prev.map((row) => row.id === doc.id ? { ...row, kind: nextKind } : row));
    showToast(nextKind === "syllabus" ? "Marked as syllabus" : "Marked as PYQ");
  }

  async function toggleDocument(doc: ExamDocument) {
    if (!isAdmin) return showToast("Only admins can edit content");
    const next = !doc.is_active;
    const { error } = await supabase.from("documents").update({ is_active: next }).eq("id", doc.id);
    if (error) return showToast(friendlyError(error));
    setDocuments((prev) => prev.map((row) => row.id === doc.id ? { ...row, is_active: next } : row));
    showToast(next ? "Document published" : "Document hidden");
  }

  async function deleteDocument(doc: ExamDocument) {
    if (!isAdmin) return showToast("Only admins can edit content");
    const marker = "/storage/v1/object/public/exam-docs/";
    const markerIndex = doc.url.indexOf(marker);
    if (markerIndex >= 0) {
      const path = decodeURIComponent(doc.url.slice(markerIndex + marker.length).split("?")[0]);
      await supabase.storage.from("exam-docs").remove([path]);
    }
    const { error } = await supabase.from("documents").delete().eq("id", doc.id);
    if (error) return showToast(friendlyError(error));
    setDocuments((prev) => prev.filter((row) => row.id !== doc.id));
    showToast("Document deleted");
  }

  async function addGlobalCard() {
    if (!isAdmin) return showToast("Only admins can add global cards");
    if (!cardQuestion.trim() || !cardAnswer.trim()) return showToast("Add a question and an answer before saving the global card.");
    const { data, error } = await supabase.from("flashcards").insert({ subject_id: cardSubject, module: cardModule.trim().slice(0, 60), question: cardQuestion.trim().slice(0, 220), answer: cardAnswer.trim().slice(0, 360), owner_id: null }).select().single();
    if (error) return showToast(friendlyError(error));
    setGlobalCards((prev) => [data as GlobalCard, ...prev]);
    setCardQuestion(""); setCardAnswer("");
    showToast("Global card added");
  }

  async function deleteGlobalCard(card: GlobalCard) {
    if (!isAdmin) return showToast("Only admins can edit global cards");
    const { error } = await supabase.from("flashcards").delete().eq("id", card.id);
    if (error) return showToast(friendlyError(error));
    setGlobalCards((prev) => prev.filter((row) => row.id !== card.id));
    showToast("Global card deleted");
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (loading) return <main className="wrap"><div className="panel">Loading admin dashboard…</div></main>;

  return (
    <main className="wrap admin-layout">
      <header className="admin-header">
        <div><h1 className="display">Uncooked control room</h1><p className="muted">Signed in as {profile.display_name || "Admin"} · role: {profile.role}</p></div>
        <div className="row-actions"><Link className="button" href="/">Back to tracker</Link><button className="button ghost" onClick={signOut}>Sign out</button></div>
      </header>

      {error && <section className="panel"><strong>Admin data error</strong><p className="muted">{error}</p></section>}

      <div className="tabs" role="tablist" aria-label="Admin sections"><button className="tab" aria-selected={tab === "overview"} onClick={() => setTab("overview")}>Overview</button><button className="tab" aria-selected={tab === "users"} onClick={() => setTab("users")}>Users & board</button><button className="tab" aria-selected={tab === "analytics"} onClick={() => setTab("analytics")}>Analytics</button><button className="tab" aria-selected={tab === "content"} onClick={() => setTab("content")}>Content</button></div>

      {tab === "overview" && <><div className="grid-3"><Stat label="Students" value={overview.students} detail={`${overview.total} total profiles`} /><Stat label="Average progress" value={`${overview.avg}%`} detail="Across all five subjects" /><Stat label="Hidden from board" value={overview.hidden} detail="Moderated profiles" /><Stat label="Admins" value={overview.admins} detail="Full access" /><Stat label="Moderators" value={overview.moderators} detail="Board moderation" /><Stat label="Global cards" value={globalCards.length} detail="Managed in Content" /></div><section className="panel"><h2>What each role can do</h2><p className="muted">Admins manage roles, topics, documents, and global flashcards. Moderators can view analytics and hide or restore leaderboard entries. Students only see and edit their own progress, notes, exam dates, and custom cards.</p></section></>}

      {tab === "users" && <section className="panel"><div className="admin-header"><div><h2>Users & leaderboard moderation</h2><p className="muted">Emails are intentionally not exposed in client code. Promote trusted users to moderator or admin carefully.</p></div><button className="button" onClick={loadAll}>Refresh</button></div><div className="table-wrap"><table className="table"><thead><tr><th>User</th><th>Role</th><th>Leaderboard</th><th>Overall</th><th>Actions</th></tr></thead><tbody>{analytics.map(({ profile: user, overall }) => <tr key={user.id}><td data-label="User"><strong>{user.display_name || "Student"}</strong><br /><span className="tiny muted">{user.id.slice(0, 8)} · joined {new Date(user.created_at).toLocaleDateString()}</span></td><td data-label="Role"><select className="select-inline" value={user.role} disabled={!isAdmin || user.id === profile.id || (user.role !== "admin" && adminCount >= 2)} onChange={(event) => updateRole(user, event.target.value as Profile["role"])}><option value="student">student</option><option value="moderator">moderator</option><option value="admin" disabled={user.role !== "admin" && adminCount >= 2}>admin</option></select></td><td data-label="Leaderboard">{user.leaderboard_visible ? <span className="badge">Visible</span> : <span className="badge hidden">Hidden</span>}</td><td data-label="Overall"><strong>{overall}%</strong></td><td data-label="Actions"><div className="row-actions"><button className="button" onClick={() => toggleVisibility(user)}>{user.leaderboard_visible ? "Hide" : "Restore"}</button><button className="button danger" onClick={() => clearName(user)}>Clear name</button></div></td></tr>)}</tbody></table></div></section>}

      {tab === "analytics" && <div className="admin-grid"><section className="panel"><h2>Subject averages</h2>{SUBJECTS.map((subject) => <div className="field" key={subject.id}><div className="exam-row"><strong>{subject.name}</strong><span className="muted">{subjectAverages[subject.id]}%</span></div><div className="bar"><i style={{ width: `${subjectAverages[subject.id]}%` }} /></div></div>)}</section><section className="panel"><h2>Progress distribution</h2>{distribution.map((bucket) => <div className="field" key={bucket.label}><div className="exam-row"><strong>{bucket.label}</strong><span className="muted">{bucket.count} students</span></div><div className="bar"><i style={{ width: analytics.length ? `${(bucket.count / analytics.length) * 100}%` : "0%" }} /></div></div>)}<div className="empty">Use Export via Supabase dashboard for raw CSV backups. This client intentionally avoids service-role keys.</div></section></div>}

      {tab === "content" && <div className="admin-grid"><section className="panel"><div className="admin-header"><div><h2>Topics & syllabus</h2><p className="muted">Built-in topics can be deleted only by admins; deleting a topic cascades its progress rows.</p></div><select value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)} aria-label="Subject">{SUBJECTS.map((subject) => <option value={subject.id} key={subject.id}>{subject.short_name}</option>)}</select></div><input value={topicQuery} onChange={(event) => setTopicQuery(event.target.value)} aria-label="Search topics" />{isAdmin && <div className="inline-add"><input value={newModule} onChange={(event) => setNewModule(event.target.value)} aria-label="Module" maxLength={60} /><input value={newTopic} onChange={(event) => setNewTopic(event.target.value)} onKeyDown={(event) => event.key === "Enter" && addTopic()} aria-label="New topic" /><button className="button primary" onClick={addTopic}>Add</button></div>}<div className="list" style={{ maxHeight: 420, overflow: "auto" }}>{filteredTopics.map((topic) => <div className="list-row" key={topic.id}><span className="badge">{topic.is_builtin ? "Built" : "Custom"}</span><span><strong>{topic.title}</strong><br /><span className="tiny muted">{topic.module}</span></span>{isAdmin && <button className="button danger" onClick={() => deleteTopic(topic)}>Delete</button>}</div>)}{!filteredTopics.length && <div className="empty">No topics match.</div>}</div></section>

        <section className="panel"><div className="admin-header"><div><h2>Syllabus & previous-year papers</h2><p className="muted">Upload syllabus and PYQs separately. Existing uploads can be reclassified from the list below.</p></div></div>{isAdmin && <><div className="inline-add"><input value={docTitle} onChange={(event) => setDocTitle(event.target.value)} aria-label="Title" /></div><input value={docMeta} onChange={(event) => setDocMeta(event.target.value)} aria-label="Meta" /><input id="exam-docs-syllabus-upload" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple style={{ display: "none" }} onChange={(event) => { addDocumentsFromFiles(event.target.files, "syllabus"); event.currentTarget.value = ""; }} /><input id="exam-docs-pyq-upload" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple style={{ display: "none" }} onChange={(event) => { addDocumentsFromFiles(event.target.files, "pyq"); event.currentTarget.value = ""; }} /><div className="grid-3"><label className="button primary" htmlFor="exam-docs-syllabus-upload">{uploading ? "Uploading…" : "Upload syllabus"}</label><label className="button primary" htmlFor="exam-docs-pyq-upload">{uploading ? "Uploading…" : "Upload PYQs"}</label><span className="empty" style={{ padding: 12 }}>PDF, PNG, JPG or WebP · up to 25 MB each · 10 files at a time. Choose the category before selecting files.</span></div><div className="tabs" role="group" aria-label="Filter documents"><button className="tab" aria-pressed={docListFilter === "all"} onClick={() => setDocListFilter("all")}>All <small>{documentCounts.all}</small></button><button className="tab" aria-pressed={docListFilter === "syllabus"} onClick={() => setDocListFilter("syllabus")}>Syllabus <small>{documentCounts.syllabus}</small></button><button className="tab" aria-pressed={docListFilter === "pyq"} onClick={() => setDocListFilter("pyq")}>PYQs <small>{documentCounts.pyq}</small></button></div><details className="panel" style={{ boxShadow: "none", padding: 12 }}><summary className="muted">Add from a public URL instead</summary><div className="main-stack" style={{ marginTop: 10 }}><select value={urlKind} onChange={(event) => setUrlKind(event.target.value as "syllabus" | "pyq")} aria-label="Document kind"><option value="syllabus">Syllabus</option><option value="pyq">PYQ</option></select><input value={docUrl} onChange={(event) => setDocUrl(event.target.value)} aria-label="URL" /><button className="button" onClick={addDocument}>Add document</button></div></details></>}<div className="list" style={{ maxHeight: 320, overflow: "auto" }}>{visibleDocuments.map((doc) => <div className="list-row" key={doc.id}><span className="badge">{doc.kind.toUpperCase()}</span><span><strong>{doc.title}</strong><br /><a className="tiny link" href={doc.url} target="_blank" rel="noreferrer">{doc.meta || doc.url}</a></span><div className="row-actions">{isAdmin && <><button className="button" onClick={() => toggleDocumentKind(doc)}>{doc.kind === "syllabus" ? "Mark as PYQ" : "Mark as syllabus"}</button><button className="button" onClick={() => toggleDocument(doc)}>{doc.is_active ? "Hide" : "Show"}</button><button className="button danger" onClick={() => deleteDocument(doc)}>Delete</button></>}</div></div>)}{!visibleDocuments.length && <div className="empty">No documents for this subject yet.</div>}</div>

          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}><div className="admin-header"><div><h2>Global flashcards</h2><p className="muted">Visible to every student in the selected subject.</p></div><select value={cardSubject} onChange={(event) => setCardSubject(event.target.value)} aria-label="Card subject">{SUBJECTS.map((subject) => <option value={subject.id} key={subject.id}>{subject.short_name}</option>)}</select></div>{isAdmin && <><input value={cardModule} onChange={(event) => setCardModule(event.target.value)} aria-label="Module" maxLength={60} /><input value={cardQuestion} onChange={(event) => setCardQuestion(event.target.value)} aria-label="Question" /><input value={cardAnswer} onChange={(event) => setCardAnswer(event.target.value)} onKeyDown={(event) => event.key === "Enter" && addGlobalCard()} aria-label="Answer" /><button className="button primary wide" onClick={addGlobalCard}>Add global card</button></>}<div className="list" style={{ maxHeight: 260, overflow: "auto" }}>{visibleCards.map((card) => <div className="list-row" key={card.id}><span className="badge">Global</span><span><strong>{card.question}</strong><br /><span className="tiny muted">{card.answer}</span></span>{isAdmin && <button className="button danger" onClick={() => deleteGlobalCard(card)}>Delete</button>}</div>)}{!visibleCards.length && <div className="empty">No global cards for this subject.</div>}</div></div></section></div>}

      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}

function Stat({ label, value, detail }: { label: string; value: React.ReactNode; detail: string }) {
  return <div className="stat-card"><span>{label}</span><strong>{value}</strong><em>{detail}</em></div>;
}
