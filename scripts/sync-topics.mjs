// Sync the syllabus topics in Supabase with supabase/topics.seed.json.
//
// The seed file is the canonical topic list for the five subjects. This script
// is for an existing project: it adds/updates the seed topics, migrates any
// progress from the old built-in topics where a clear mapping exists, and then
// removes built-in topics that are no longer part of the syllabus. Custom
// topics created in the admin console (is_builtin = false) are never touched.
//
// Usage:
//   node scripts/sync-topics.mjs            # dry run, no writes
//   npm run sync:topics -- --apply          # apply the changes
//
// Requires SUPABASE_SERVICE_ROLE_KEY in .env.local or the shell. Never expose
// that key with a NEXT_PUBLIC_ prefix.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = { ...loadEnvFile(path.join(process.cwd(), ".env.local")), ...process.env };
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceRoleKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local.");
  process.exit(1);
}

const apply = process.argv.includes("--apply");
const seed = JSON.parse(fs.readFileSync(path.join(process.cwd(), "supabase/topics.seed.json"), "utf8"));
const seedRows = seed.map((row) => ({ ...row, is_builtin: true }));

const keyOf = (subject, module, title) => `${subject}\u0000${module}\u0000${title}`;
const topicKey = (topic) => keyOf(topic.subject_id, topic.module, topic.title);
const seedKeys = new Set(seed.map(topicKey));

// Old topic title -> new topic title(s). Only needed where the wording changed;
// an exact title match is mapped automatically when it is unambiguous.
const PROGRESS_MAP = {
  aisc: {
    "Definition of AI, history, intelligent agents": ["Definition of AI and history of AI"],
    "Agent types, PEAS properties (3 examples)": [
      "Structure of an agent and types of agents",
      "PEAS properties",
    ],
    "Nature of environment, rationality": ["Rationality and nature of environment"],
    "Soft computing: randomness, vagueness, approximation, uncertainty": [
      "Randomness, vagueness, approximation, uncertainty",
    ],
    "Soft vs hard computing, applications": [
      "Soft computing vs hard computing",
      "Applications of AI and applications of soft computing",
    ],
    "Problem formulation (TSP, 8-puzzle, map colouring)": ["Problem formulation"],
    "Depth-limited search": ["Uninformed: Depth Limited Search, Depth First Iterative Deepening (DFID)"],
    "Hill climbing (8-puzzle)": ["Informed: Hill climbing search, A* search"],
  },
};

const supabase = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function fetchAll(table, columns) {
  const { data, error } = await supabase.from(table).select(columns);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data ?? [];
}

function chunk(values, size) {
  const out = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

const beforeTopics = await fetchAll("topics", "id, subject_id, module, title, sort_order, is_builtin");
const beforeProgress = await fetchAll("user_progress", "user_id, topic_id, done, updated_at");

const staleTopics = beforeTopics.filter((topic) => topic.is_builtin && !seedKeys.has(topicKey(topic)));
const staleIds = new Set(staleTopics.map((topic) => topic.id));

const seedBySubjectTitle = new Map();
for (const row of seed) {
  const byTitle = seedBySubjectTitle.get(row.subject_id) ?? new Map();
  byTitle.set(row.title, [...(byTitle.get(row.title) ?? []), row]);
  seedBySubjectTitle.set(row.subject_id, byTitle);
}

function targetTitlesFor(topic) {
  const explicit = PROGRESS_MAP[topic.subject_id]?.[topic.title];
  if (explicit) return explicit;
  const sameTitle = seedBySubjectTitle.get(topic.subject_id)?.get(topic.title) ?? [];
  return sameTitle.length === 1 ? [topic.title] : [];
}

const topicById = new Map(beforeTopics.map((topic) => [topic.id, topic]));
const progressPlan = [];
const unmapped = [];
for (const row of beforeProgress) {
  if (!staleIds.has(row.topic_id)) continue; // topic survives, progress stays put
  const topic = topicById.get(row.topic_id);
  const titles = topic ? targetTitlesFor(topic) : [];
  if (!titles.length) {
    unmapped.push({ row, topic });
    continue;
  }
  for (const title of titles) {
    progressPlan.push({
      source: `${row.user_id}:${row.topic_id}`,
      user_id: row.user_id,
      subject_id: topic.subject_id,
      title,
      done: row.done,
      updated_at: row.updated_at,
    });
  }
}

const unresolvedTargets = progressPlan.filter(
  (row) => !seedBySubjectTitle.get(row.subject_id)?.has(row.title)
);
if (unresolvedTargets.length) {
  console.error("Progress mapping points at topics that are not in the seed:");
  for (const row of unresolvedTargets) console.error(`  - ${row.subject_id} / ${row.title}`);
  process.exit(1);
}

const subjectCounts = {};
for (const row of seed) subjectCounts[row.subject_id] = (subjectCounts[row.subject_id] ?? 0) + 1;

console.log(`Seed: ${seed.length} topics (${Object.entries(subjectCounts).map(([id, n]) => `${id} ${n}`).join(", ")})`);
console.log(`Existing: ${beforeTopics.length} topics, ${beforeProgress.length} progress rows`);
console.log(`Built-in topics to remove: ${staleTopics.length}`);
console.log(
  `Progress rows that can be mapped: ${progressPlan.length} target row(s) from ${new Set(progressPlan.map((row) => row.source)).size} progress row(s)`
);
if (unmapped.length) {
  console.log("Progress that will be dropped (no unambiguous new topic):");
  for (const { row, topic } of unmapped) {
    console.log(`  - ${topic?.subject_id ?? "?"} / ${topic?.title ?? row.topic_id}`);
  }
}

if (!apply) {
  console.log("\nDry run only. Re-run with --apply (or npm run sync:topics -- --apply) to write.");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = path.join(os.tmpdir(), `uncooked-topics-backup-${stamp}.json`);
fs.writeFileSync(
  backupPath,
  JSON.stringify({ createdAt: new Date().toISOString(), topics: beforeTopics, user_progress: beforeProgress }, null, 2)
);
console.log(`\nBackup written to ${backupPath}`);

// 1. Add/update the seed topics.
for (const rows of chunk(seedRows, 100)) {
  const { error } = await supabase
    .from("topics")
    .upsert(rows, { onConflict: "subject_id,module,title" });
  if (error) throw new Error(`Could not upsert topics: ${error.message}`);
}

// 2. Read the topics back so progress can point at their real UUIDs.
const afterTopics = await fetchAll("topics", "id, subject_id, module, title, sort_order, is_builtin");
const seedTopicByKey = new Map(
  afterTopics.filter((topic) => seedKeys.has(topicKey(topic))).map((topic) => [topicKey(topic), topic])
);

// 3. Copy progress onto the mapped new topics before the old rows cascade away.
const mappedRows = [];
for (const plan of progressPlan) {
  const target = [...(seedBySubjectTitle.get(plan.subject_id)?.get(plan.title) ?? [])]
    .map((row) => seedTopicByKey.get(keyOf(row.subject_id, row.module, row.title)))
    .find(Boolean);
  if (!target) continue;
  mappedRows.push({
    user_id: plan.user_id,
    topic_id: target.id,
    done: plan.done,
    updated_at: plan.updated_at,
  });
}

for (const rows of chunk(mappedRows, 100)) {
  const { error } = await supabase
    .from("user_progress")
    .upsert(rows, { onConflict: "user_id,topic_id" });
  if (error) throw new Error(`Could not migrate progress: ${error.message}`);
}

// 4. Remove built-in topics that are no longer in the syllabus. This cascades
//    any remaining progress rows for those topics.
for (const ids of chunk([...staleIds], 50)) {
  const { error } = await supabase.from("topics").delete().in("id", ids);
  if (error) throw new Error(`Could not delete stale topics: ${error.message}`);
}

// 5. Verify the final state.
const finalTopics = await fetchAll("topics", "id, subject_id, module, title, is_builtin");
const finalProgress = await fetchAll("user_progress", "user_id, topic_id");
const missing = seed.filter((row) => !finalTopics.some((topic) => topicKey(topic) === topicKey(row)));

const finalCounts = {};
for (const topic of finalTopics) finalCounts[topic.subject_id] = (finalCounts[topic.subject_id] ?? 0) + 1;

console.log("Done.");
console.log(`Topics now: ${finalTopics.length} (${Object.entries(finalCounts).map(([id, n]) => `${id} ${n}`).join(", ")})`);
console.log(`Progress rows now: ${finalProgress.length} (${mappedRows.length} migrated)`);
if (missing.length) {
  console.error(`WARNING: ${missing.length} seed topic(s) are missing after sync.`);
  process.exit(1);
}
