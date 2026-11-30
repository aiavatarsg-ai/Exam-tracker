const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
const ALLOWED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp"]);
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES_PER_UPLOAD = 10;
const HEADER_BYTES = 16;

/** Extension -> the MIME type that extension is allowed to declare. */
const EXTENSION_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function extensionOf(name: string) {
  return name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
}

/**
 * Content sniffing: the declared MIME type and the file extension are both
 * attacker-controlled, so the leading bytes are what actually identify the file.
 * Returns the MIME type the bytes imply, or null when nothing matches.
 */
export async function detectFileType(file: File): Promise<string | null> {
  if (file.size < HEADER_BYTES) return null;

  let header: Uint8Array;
  try {
    header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  } catch {
    return null;
  }

  const ascii = (start: number, end: number) =>
    String.fromCharCode(...header.subarray(start, Math.min(end, header.length)));

  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (header[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Server-side validation for exam document uploads. Every rule is re-checked
 * against the Supabase storage bucket (allowed_mime_types + file_size_limit),
 * so a bypass here still cannot land an unexpected file type.
 */
export async function validateExamDocumentUpload(files: File[]): Promise<string | null> {
  if (!files.length) return "Choose at least one file to upload.";
  if (files.length > MAX_FILES_PER_UPLOAD) return `Upload at most ${MAX_FILES_PER_UPLOAD} files at once.`;

  for (const file of files) {
    if (file.size <= 0) return `${file.name}: the file is empty.`;
    if (file.size > MAX_BYTES) return `${file.name}: maximum file size is 25 MB.`;

    const extension = extensionOf(file.name);
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return `${file.name}: only PDF, PNG, JPG and WEBP files are allowed.`;
    }
    if (file.name.includes("/") || file.name.includes("\\") || file.name.includes("\0")) {
      return `${file.name}: the file name contains unsupported characters.`;
    }

    // The declared type, the extension and the actual bytes must all agree.
    const declared = file.type ? file.type.split(";")[0].trim().toLowerCase() : "";
    if (declared && !ALLOWED_MIME_TYPES.has(declared)) {
      return `${file.name}: only PDF, PNG, JPG and WEBP files are allowed.`;
    }
    if (declared && declared !== EXTENSION_MIME[extension]) {
      return `${file.name}: the file extension and its content type do not match.`;
    }

    const sniffed = await detectFileType(file);
    if (!sniffed) {
      return `${file.name}: this file is not a real PDF or image. Remove macros or re-export it.`;
    }
    if (sniffed !== EXTENSION_MIME[extension]) {
      return `${file.name}: the contents are a ${sniffed} file, not ${EXTENSION_MIME[extension]}.`;
    }
    if (declared && declared !== sniffed) {
      return `${file.name}: the reported type does not match the file contents.`;
    }
  }

  return null;
}

/** Strip everything except a safe slug so a name can never influence a storage path. */
export function sanitizeUploadFilename(name: string) {
  const extension = extensionOf(name);
  const stem = name
    .replace(/\.[^.]+$/, "")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "document";
  return `${stem}${extension}`.toLowerCase();
}
