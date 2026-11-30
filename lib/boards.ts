import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";

/**
 * Board sharing and persistence helpers.
 *
 * A share token is a capability: holding the URL is what grants access, so the
 * token is 128 bits of randomness written as 32 hex characters. It is the only
 * secret involved — there is no invitee list to look up and nothing to guess.
 */

/** Mirrors the `board_shares_token_shape` CHECK constraint in schema.sql. */
export const BOARD_TOKEN_PATTERN = /^[0-9a-f]{32}$/;

/** The serialized Excalidraw scene stored in `boards.scene`. */
export type BoardScene = ExcalidrawInitialDataState;

/**
 * Mirrors the `boards_scene_shape` CHECK constraint. The client checks first so
 * the person drawing gets told what to do about it instead of a generic
 * "field is too long" from the database.
 */
export const MAX_BOARD_CHARS = 16 * 1024 * 1024;

export type SaveState = "loading" | "ready" | "saving" | "saved" | "error" | "too-large";

export type BoardShare = {
  token: string;
  can_edit: boolean;
  created_at: string;
};

export function createShareToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function boardShareUrl(token: string): string {
  if (typeof window === "undefined") return `/board/${token}`;
  return `${window.location.origin}/board/${token}`;
}

export function isBoardToken(value: string): boolean {
  return BOARD_TOKEN_PATTERN.test(value);
}

/** Copy a share link, falling back to a hidden textarea where the API is absent. */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const field = document.createElement("textarea");
    field.value = value;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(field);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Accepts what a person actually types into a share box — "example.com/x" — and
 * returns an absolute http(s) URL, or null when it cannot be made safe.
 */
export function normalizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
