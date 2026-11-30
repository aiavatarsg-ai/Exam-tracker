"use client";

import { useCallback, useMemo } from "react";
import Link from "next/link";
import BoardCanvas from "./BoardCanvas";
import { createClient } from "@/lib/supabase/client";
import { SUBJECTS } from "@/lib/data";
import type { BoardScene } from "@/lib/boards";

type Props = {
  token: string;
  subjectId: string;
  canEdit: boolean;
};

/**
 * A board opened from a share link.
 *
 * The token is the credential: every read and write goes through
 * `load_board_share`/`save_board_share`, which check it server-side, so this
 * component never needs (or gets) access to anyone else's rows.
 */
export default function SharedBoard({ token, subjectId, canEdit }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const subject = SUBJECTS.find((item) => item.id === subjectId);

  const loadScene = useCallback(async () => {
    const { data, error } = await supabase.rpc("load_board_share", { requested_token: token });
    if (error) {
      if (error.code === "PGRST202") {
        throw new Error("Board sharing needs a database update — re-run supabase/schema.sql, then reload.");
      }
      throw error;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error("This link is no longer active.");
    return (row.scene ?? null) as BoardScene | null;
  }, [supabase, token]);

  const saveScene = useCallback(
    async (scene: BoardScene) => {
      const { error } = await supabase.rpc("save_board_share", { requested_token: token, new_scene: scene });
      if (error) throw error;
    },
    [supabase, token],
  );

  return (
    <main className="wrap shared-page">
      <header className="shared-head">
        <Link className="brand-link shared-brand" href="/" aria-label="Uncooked home">
          <img src="/brand/uncooked-icon-dark.png" alt="" width="44" height="44" />
        </Link>
        <div className="shared-title">
          <p className="context-label">Shared board</p>
          <h1>{subject ? subject.name : "Study board"}</h1>
          <p className="muted tiny">
            {canEdit
              ? "You can draw on this board. Changes are saved to the owner's board."
              : "View only — the owner has not allowed edits."}
          </p>
        </div>
        <span className={`badge ${canEdit ? "share-can-edit" : "share-can-view"}`}>
          {canEdit ? "Can edit" : "View only"}
        </span>
      </header>

      <section className="panel">
        <BoardCanvas
          boardKey={`share:${token}`}
          loadScene={loadScene}
          saveScene={saveScene}
          editable={canEdit}
        />
      </section>

      <p className="tiny muted shared-foot">
        <Link className="link" href="/">Open Uncooked</Link> to track your own syllabus, notes and boards.
      </p>
    </main>
  );
}
