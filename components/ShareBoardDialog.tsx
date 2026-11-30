"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { friendlyError } from "@/lib/errors";
import { boardShareUrl, copyText, createShareToken, type BoardShare } from "@/lib/boards";

type Props = {
  supabase: SupabaseClient;
  ownerId: string;
  subjectId: string;
  onClose: () => void;
  onToast: (message: string) => void;
};

type Permission = "view" | "edit";

/**
 * Create and revoke share links for the current board.
 *
 * The link row needs a board row to point at, so opening the dialog makes sure
 * one exists first — a board nobody has drawn on yet has no row of its own.
 * Tokens are generated here with `crypto.getRandomValues` and only ever sent to
 * the database; the list below shows links the signed-in owner created.
 */
export default function ShareBoardDialog({ supabase, ownerId, subjectId, onClose, onToast }: Props) {
  const [permission, setPermission] = useState<Permission>("view");
  const [links, setLinks] = useState<BoardShare[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [created, setCreated] = useState("");
  const [copied, setCopied] = useState("");

  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const loadLinks = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const { data: existing, error: selectError } = await supabase
        .from("boards")
        .select("user_id")
        .eq("user_id", ownerId)
        .eq("subject_id", subjectId)
        .maybeSingle();
      if (selectError) throw selectError;

      if (!existing) {
        const { error: insertError } = await supabase
          .from("boards")
          .insert({ user_id: ownerId, subject_id: subjectId });
        // Lost a race with another tab that created the same row.
        if (insertError && insertError.code !== "23505") throw insertError;
      }

      const { data, error: sharesError } = await supabase
        .from("board_shares")
        .select("token, can_edit, created_at")
        .eq("user_id", ownerId)
        .eq("subject_id", subjectId)
        .order("created_at", { ascending: false });
      if (sharesError) throw sharesError;
      setLinks((data ?? []) as BoardShare[]);
    } catch (err) {
      setError(friendlyError(err, "Share links could not be loaded."));
    } finally {
      setBusy(false);
    }
  }, [supabase, ownerId, subjectId]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  async function createLink() {
    setBusy(true);
    setError("");
    try {
      const token = createShareToken();
      const { error: insertError } = await supabase.from("board_shares").insert({
        token,
        user_id: ownerId,
        subject_id: subjectId,
        can_edit: permission === "edit",
      });
      if (insertError) throw insertError;
      setCreated(token);
      setCopied("");
      await loadLinks();
    } catch (err) {
      setError(friendlyError(err, "That link could not be created."));
      setBusy(false);
    }
  }

  async function revoke(token: string) {
    setError("");
    const { error: deleteError } = await supabase
      .from("board_shares")
      .delete()
      .eq("token", token);
    if (deleteError) {
      setError(friendlyError(deleteError, "That link could not be revoked."));
      return;
    }
    if (created === token) setCreated("");
    await loadLinks();
    onToast("Share link revoked");
  }

  async function copy(value: string, label: string) {
    const ok = await copyText(value);
    if (!ok) {
      setError("Copying is blocked in this browser. Select the link and copy it manually.");
      return;
    }
    setCopied(label);
    onToast("Link copied");
    window.setTimeout(() => setCopied(""), 2000);
  }

  const createdUrl = created ? boardShareUrl(created) : "";

  return (
    <div className="dialog-shell" onClick={onClose}>
      <section
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="admin-header">
          <div>
            <p className="context-label">Sharing</p>
            <h2 id="share-title">Share this board</h2>
          </div>
          <button ref={closeRef} className="button icon-button" onClick={onClose} aria-label="Close share dialog">
            ×
          </button>
        </div>

        <p className="muted">
          Anyone with the link can open this board once they sign in. Revoke a link whenever you want it to stop
          working.
        </p>

        <div className="tabs" role="group" aria-label="Link permission">
          <button className="tab" aria-pressed={permission === "view"} onClick={() => setPermission("view")}>
            View only
          </button>
          <button className="tab" aria-pressed={permission === "edit"} onClick={() => setPermission("edit")}>
            Can edit
          </button>
        </div>
        <p className="tiny muted">
          {permission === "view"
            ? "View only — they can look around and pan the canvas, but not change it."
            : "Can edit — they can draw, move and add photos to your board."}
        </p>

        <div className="row-actions">
          <button className="button primary" type="button" onClick={createLink} disabled={busy}>
            {links.length ? "Create another link" : "Create link"}
          </button>
        </div>

        {createdUrl && (
          <div className="panel nested-panel share-result">
            <label className="field">
              <span>Share link</span>
              <input
                readOnly
                value={createdUrl}
                aria-label="Share link"
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <div className="row-actions">
              <button className="button primary" type="button" onClick={() => copy(createdUrl, created)}>
                {copied === created ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>
        )}

        {busy && !links.length && <p className="muted tiny">Loading links…</p>}

        {links.length > 0 && (
          <div className="list">
            <p className="tiny muted">Active links</p>
            {links.map((link) => {
              const url = boardShareUrl(link.token);
              return (
                <div className="list-row" key={link.token}>
                  <span className={`badge ${link.can_edit ? "share-can-edit" : "share-can-view"}`}>
                    {link.can_edit ? "Edit" : "View"}
                  </span>
                  <span className="share-link-text">
                    <b className="tiny">{url}</b>
                    <small className="muted tiny">
                      Created {new Date(link.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                    </small>
                  </span>
                  <div className="row-actions">
                    <button className="button" type="button" onClick={() => copy(url, link.token)}>
                      {copied === link.token ? "Copied" : "Copy"}
                    </button>
                    <button className="button danger" type="button" onClick={() => revoke(link.token)}>
                      Revoke
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {error && (
          <p className="form-message error-message" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
