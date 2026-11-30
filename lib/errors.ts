/**
 * Turn database and network failures into something a person can act on, while
 * keeping Postgres internals (table names, constraint names, SQL fragments)
 * out of the UI and out of anything that might be screenshotted or logged.
 */

const KNOWN_MESSAGES: Array<[RegExp, string]> = [
  [/duplicate key value|already exists/i, "That already exists. Pick a different value."],
  [/row-level security|permission denied|not authorized|42501/i, "Your account is not allowed to do that."],
  [/check constraint|value too long|too long or in the wrong format/i, "One of the fields is too long or in the wrong format."],
  [/not found|PGRST116|no rows returned/i, "That item no longer exists — someone may have deleted it."],
  [/rate limit|too many requests|429/i, "Too many attempts. Wait a minute and try again."],
  [/fetch failed|network|Failed to fetch|load failed/i, "Could not reach the server. Check your connection and try again."],
  [/jwt|refresh token|not authenticated/i, "Your session has expired. Sign in again."],
  [/storage|payload too large|exceeds/i, "That file is too large or not an allowed type."],
  [/only two admin accounts/i, "Only two admin accounts can exist."],
];

/** Anything that reads like a schema/query detail is not shown to a user. */
const TECHNICAL = /(syntax|column|relation|pg_[a-z]+|pgrst|constraint|uuid|subquery|operator|schema|foreign key|detail:|hint:)/i;

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const value = (error as { message?: unknown }).message;
    if (typeof value === "string") return value;
  }
  return "";
}

export function friendlyError(error: unknown, fallback = "Something went wrong. Please try again."): string {
  const message = messageOf(error).trim();
  if (!message) return fallback;

  for (const [pattern, text] of KNOWN_MESSAGES) {
    if (pattern.test(message)) return text;
  }

  if (TECHNICAL.test(message) || message.length > 160) return fallback;
  return message;
}
