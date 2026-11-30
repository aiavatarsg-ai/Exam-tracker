// Upload local syllabus/PYQ files to the `exam-docs` bucket and register them in
// the `documents` table, exactly the way the admin dashboard does.
// Requires a service role key (never expose it with a NEXT_PUBLIC_ prefix).
//
// Required in .env.local (or the shell):
//   NEXT_PUBLIC_SUPABASE_URL=...
//   SUPABASE_SERVICE_ROLE_KEY=...
//
// Run:
//   node scripts/import-exam-docs.mjs --subject se --kind pyq "C:\path\SE May 2025.pdf" ...
//
// Options:
//   --subject <id>        Subject id from the subjects table (e.g. se, cn).
//   --kind <kind>         "pyq" or "syllabus". Defaults to "pyq".
//   --prefix <text>       Prepended to each file's name to build the title.
//   --strip-prefix <text>  Removes this leading text from each file name first.
//   --meta <text>         Overrides the per-document meta line.
//   --dry-run             Print what would be uploaded without touching Supabase.
//
// Re-running is safe: documents that already exist with the same subject,
// kind and title are skipped instead of duplicated.

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const BUCKET = "exam-docs";
const MAX_BYTES = 25 * 1024 * 1024;
const EXTENSION_MIME = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (const raw of lines) {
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

function parseArgs(argv) {
  const options = { files: [], subject: "", kind: "pyq", prefix: "", stripPrefix: "", meta: "", dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--subject") options.subject = argv[++i] ?? "";
    else if (arg === "--kind") options.kind = argv[++i] ?? "";
    else if (arg === "--prefix") options.prefix = argv[++i] ?? "";
    else if (arg === "--strip-prefix") options.stripPrefix = argv[++i] ?? "";
    else if (arg === "--meta") options.meta = argv[++i] ?? "";
    else options.files.push(arg);
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));

if (!options.subject) fail("Missing --subject (for example: --subject se).");
if (!["pyq", "syllabus"].includes(options.kind)) fail('Missing or invalid --kind. Use "pyq" or "syllabus".');
if (!options.files.length) fail("Pass at least one file path to import.");

const env = { ...loadEnvFile(path.join(process.cwd(), ".env.local")), ...process.env };
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

if (!url) fail("Missing NEXT_PUBLIC_SUPABASE_URL in .env.local.");
if (!serviceRoleKey) fail("Missing SUPABASE_SERVICE_ROLE_KEY. Add it to .env.local or export it in your shell.");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function extensionOf(name) {
  return name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
}

function sanitizeUploadFilename(name) {
  const extension = extensionOf(name);
  const stem = name
    .replace(/\.[^.]+$/, "")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "document";
  return `${stem}${extension}`.toLowerCase();
}

/** Content sniffing, matching lib/upload.ts so bad files fail before storage. */
function detectFileType(buffer) {
  if (buffer.length < 16) return null;
  const ascii = (start, end) => buffer.subarray(start, end).toString("latin1");
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (buffer[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Session key + label from a file name like "SE May 2025" or "SE december 2023". */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "se may 2023" -> "se May 2023", so titles read consistently regardless of file names. */
function capitalizeMonths(text) {
  return MONTHS.reduce((out, month) => out.replace(new RegExp(`\\b${month.slice(0, 3)}[a-z]*\\b`, "gi"), (matched) => {
    const normalized = matched.toLowerCase();
    const full = MONTHS.find((name) => name.startsWith(normalized.slice(0, 3))) ?? month;
    return `${full.charAt(0).toUpperCase()}${full.slice(1)}`;
  }), text);
}

function sessionOf(file) {
  const match = path.basename(file).match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_-]*(\d{4})/i);
  if (!match) return { key: null, label: "" };
  const monthIndex = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(match[1].toLowerCase());
  const month = MONTHS[monthIndex] ?? match[1];
  return { key: Number(match[2]) * 100 + monthIndex + 1, label: `${month.charAt(0).toUpperCase()}${month.slice(1)} ${match[2]}` };
}

const files = options.files.map((file) => {
  const absolute = path.resolve(file);
  if (!fs.existsSync(absolute)) fail(`File not found: ${absolute}`);
  const extension = extensionOf(absolute);
  const mime = EXTENSION_MIME[extension];
  if (!mime) fail(`${path.basename(absolute)}: only PDF, PNG, JPG and WEBP files are allowed.`);

  const buffer = fs.readFileSync(absolute);
  if (!buffer.length) fail(`${path.basename(absolute)}: the file is empty.`);
  if (buffer.length > MAX_BYTES) fail(`${path.basename(absolute)}: maximum file size is 25 MB.`);
  const sniffed = detectFileType(buffer);
  if (sniffed !== mime) fail(`${path.basename(absolute)}: contents do not look like ${mime}.`);

  let stem = path.basename(absolute).replace(/\.[^.]+$/, "").trim();
  if (options.stripPrefix) {
    const strip = options.stripPrefix.toLowerCase();
    if (stem.toLowerCase().startsWith(strip)) stem = stem.slice(options.stripPrefix.length).trim();
  }
  const session = sessionOf(absolute);
  const title = capitalizeMonths(`${options.prefix}${stem}`).replace(/\s+/g, " ").trim().slice(0, 140);
  return { absolute, mime, buffer, title, ...session };
});

// Newest session first, undated files keep the order they were passed in.
files.sort((a, b) => {
  if (a.key === null || b.key === null) return 0;
  return b.key - a.key;
});

const supabase = createClient(url, serviceRoleKey, { auth: { persistSession: false } });

const { data: existing, error: existingError } = await supabase
  .from("documents")
  .select("title, sort_order")
  .eq("subject_id", options.subject)
  .eq("kind", options.kind);
if (existingError) fail(`Could not read existing documents: ${existingError.message}`);

const existingTitles = new Set((existing ?? []).map((row) => row.title));
const maxSort = (existing ?? []).reduce((max, row) => Math.max(max, row.sort_order ?? 0), 0);
let nextSort = Math.max(maxSort, 100000) + 10;
let uploaded = 0;
let skipped = 0;

for (const file of files) {
  if (existingTitles.has(file.title)) {
    console.log(`skip   ${file.title} (already registered)`);
    skipped += 1;
    continue;
  }

  const safeName = sanitizeUploadFilename(path.basename(file.absolute));
  const objectPath = `${options.subject}/${options.kind}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
  const meta = options.meta || (options.kind === "pyq" ? (file.label ? `${file.label} previous-year paper` : "Previous-year paper") : "Syllabus");

  if (options.dryRun) {
    console.log(`dry    ${file.title} -> ${BUCKET}/${objectPath} (meta: "${meta}", sort ${nextSort})`);
    nextSort += 10;
    continue;
  }

  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(objectPath, file.buffer, {
    cacheControl: "3600",
    contentType: file.mime,
    upsert: false,
  });
  if (uploadError) fail(`Upload failed for ${path.basename(file.absolute)}: ${uploadError.message}`);

  const { data: publicUrl } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
  const { error: insertError } = await supabase.from("documents").insert({
    subject_id: options.subject,
    kind: options.kind,
    title: file.title,
    meta,
    url: publicUrl.publicUrl,
    sort_order: nextSort,
    is_active: true,
  });
  if (insertError) {
    // Do not leave an orphaned object behind if the row cannot be created.
    await supabase.storage.from(BUCKET).remove([objectPath]);
    fail(`Insert failed for ${file.title}: ${insertError.message}`);
  }

  console.log(`add    ${file.title} -> ${publicUrl.publicUrl}`);
  existingTitles.add(file.title);
  nextSort += 10;
  uploaded += 1;
}

console.log(`\n${options.dryRun ? "Dry run" : "Import"} complete: ${uploaded} added, ${skipped} skipped, ${files.length} total.`);
