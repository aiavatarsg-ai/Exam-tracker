"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  mutateElement,
  serializeAsJSON,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";
import { friendlyError } from "@/lib/errors";
import { MAX_BOARD_CHARS, normalizeLinkUrl, type BoardScene, type SaveState } from "@/lib/boards";
import "./excalidraw-setup";

/** What Excalidraw hands to `onChange`, kept as a tuple so it can be queued. */
type Snapshot = Parameters<NonNullable<ExcalidrawProps["onChange"]>>;

type Queued = { snapshot: Snapshot; boardKey: string };

type Props = {
  /** Changes when the board changes — reloads the canvas and tags queued saves. */
  boardKey: string;
  /** Resolve the stored scene, or null when the board has never been drawn on. */
  loadScene: () => Promise<BoardScene | null>;
  /** Persist a scene. Rejecting surfaces the failure in the status pill. */
  saveScene: (scene: BoardScene) => Promise<void>;
  /** False renders a read-only canvas with no toolbar (a shared, view-only link). */
  editable?: boolean;
  /** Extra toolbar controls; the Share button is passed in from the panel. */
  actions?: ReactNode;
};

/**
 * A one-line description of a failure that survives odd shapes. Supabase error
 * objects and DOM exceptions can serialise to `{}` in devtools, which is how a
 * missing table ends up logged as an unexplained empty object.
 */
function errorDetail(err: unknown): string {
  if (err && typeof err === "object") {
    const candidate = err as { code?: unknown; message?: unknown };
    const parts = [
      typeof candidate.code === "string" ? candidate.code : "",
      typeof candidate.message === "string" ? candidate.message : "",
    ].filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  return String(err);
}

/** Long enough that a stroke does not write once per pointer move. */
const SAVE_DEBOUNCE_MS = 900;

/**
 * JSON with object keys in a fixed order. Postgres `jsonb` reorders keys on
 * storage, so a plain stringify would make every freshly loaded board look
 * different from the scene in the editor and trigger a pointless write.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

/**
 * The drawing board: Excalidraw with debounced autosave.
 *
 * Storage is injected rather than assumed, so the same canvas serves the
 * owner's row (direct reads and writes under row-level security) and a shared
 * link (the token-authenticated `load_board_share`/`save_board_share` calls).
 *
 * Saving is debounced and chained — every write waits for the previous one, so
 * a fast edit never lands out of order. The scene is serialised inside the
 * debounce rather than on every pointer move, which keeps a board with photos
 * from stringifying megabytes on each mouse event.
 */
export default function BoardCanvas({
  boardKey,
  loadScene,
  saveScene,
  editable = true,
  actions,
}: Props) {
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [initialScene, setInitialScene] = useState<BoardScene | null>(null);
  const [status, setStatus] = useState<SaveState>("loading");
  const [detail, setDetail] = useState("");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState("");
  const [loadNonce, setLoadNonce] = useState(0);

  const linkInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // Callbacks are read through refs so a caller can pass inline closures without
  // the load effect re-running on every render.
  const loadRef = useRef(loadScene);
  const saveRef = useRef(saveScene);

  const savedRef = useRef<string | null>(null);
  const pendingRef = useRef<Queued | null>(null);
  const attemptRef = useRef<{ snapshot: Snapshot; boardKey: string } | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    loadRef.current = loadScene;
    saveRef.current = saveScene;
  });

  useEffect(() => {
    mountedRef.current = true;
    setPhase("loading");
    setStatus("loading");
    setDetail("");

    (async () => {
      try {
        const scene = await loadRef.current();
        if (!mountedRef.current) return;
        savedRef.current = scene ? stableStringify(scene) : null;
        setInitialScene(scene);
        setPhase("ready");
        setStatus("saved");
      } catch (err) {
        if (!mountedRef.current) return;
        // PostgrestError and friends can serialise to `{}` in some devtools, so
        // print the identifying fields out loud instead of an opaque object.
        console.error(`Board could not be loaded: ${errorDetail(err)}`, err);
        setDetail(friendlyError(err, "This board could not be loaded."));
        setPhase("error");
      }
    })();

    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      // Flush the debounce so switching views does not drop the last stroke.
      // A queued snapshot from another board is dropped instead of mis-saved.
      const queued = pendingRef.current;
      pendingRef.current = null;
      if (queued && queued.boardKey === boardKey) {
        void write(queued.snapshot, true);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardKey, loadNonce]);

  /** Serialise a snapshot and queue it behind any write already in flight. */
  const write = useCallback(
    async (snapshot: Snapshot, silent: boolean) => {
      const [elements, appState, files] = snapshot;
      attemptRef.current = { snapshot, boardKey };

      let scene: BoardScene;
      let stable: string;
      try {
        const payload = serializeAsJSON(elements, appState, files, "local");
        if (payload.length > MAX_BOARD_CHARS) {
          if (!silent && mountedRef.current) {
            setStatus("too-large");
            setDetail("This board is over the 16 MB limit. Remove a photo, or start a second board.");
          }
          return;
        }
        scene = JSON.parse(payload) as BoardScene;
        stable = stableStringify(scene);
      } catch (err) {
        if (!silent && mountedRef.current) {
          setStatus("error");
          setDetail(friendlyError(err, "This board could not be saved."));
        }
        return;
      }

      // Nothing changed — but if a write is still in flight it may be older
      // than this snapshot, so only skip when the queue is empty.
      if (stable === savedRef.current && inFlightRef.current === 0) {
        if (!silent && mountedRef.current) {
          setStatus("saved");
          setDetail("");
        }
        return;
      }

      inFlightRef.current += 1;
      chainRef.current = chainRef.current
        .then(async () => {
          await saveRef.current(scene);
          if (silent || !mountedRef.current) return;
          savedRef.current = stable;
          if (pendingRef.current) setStatus("saving");
          else {
            setStatus("saved");
            setDetail("");
          }
        })
        .catch((err) => {
          if (silent || !mountedRef.current) return;
          setStatus("error");
          setDetail(friendlyError(err, "The board could not be saved. Check your connection, then retry."));
        })
        .finally(() => {
          inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        });
    },
    [boardKey],
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => setTheme(query.matches ? "dark" : "light");
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (linkOpen) linkInputRef.current?.focus();
  }, [linkOpen]);

  // The stored scene carries no scroll position, so fit whatever is on the
  // board into view instead of opening at an empty corner of the canvas.
  useEffect(() => {
    if (!api || phase !== "ready") return;
    const timer = window.setTimeout(() => {
      try {
        const elements = api.getSceneElements();
        if (elements.length) {
          api.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.7, animate: false });
        }
      } catch {
        // Nothing to fit — an empty canvas is already in view.
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [api, phase, initialScene]);

  const handleChange = useCallback(
    (snapshot: Snapshot) => {
      if (!mountedRef.current || !editable) return;
      pendingRef.current = { snapshot, boardKey };
      setStatus("saving");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const queued = pendingRef.current;
        pendingRef.current = null;
        if (queued && queued.boardKey === boardKey) void write(queued.snapshot, false);
      }, SAVE_DEBOUNCE_MS);
    },
    [boardKey, editable, write],
  );

  const retrySave = useCallback(() => {
    const queued = pendingRef.current;
    if (queued && queued.boardKey === boardKey) {
      pendingRef.current = null;
      void write(queued.snapshot, false);
      return;
    }
    if (attemptRef.current && attemptRef.current.boardKey === boardKey) {
      void write(attemptRef.current.snapshot, false);
    }
  }, [boardKey, write]);

  const applyLink = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const url = normalizeLinkUrl(linkValue);
    if (!url) {
      setLinkError("Enter a web address, like example.com/revision.");
      return;
    }
    if (!api) return;

    const appState = api.getAppState();
    const elements = api.getSceneElements();
    const selected = elements.filter((element) => appState.selectedElementIds[element.id]);

    if (selected.length) {
      const ids = new Set(selected.map((element) => element.id));
      api.updateScene({
        elements: elements.map((element) => (ids.has(element.id) ? mutateElement(element, { link: url }) : element)),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    } else {
      const rect = canvasRef.current?.getBoundingClientRect();
      const center = viewportCoordsToSceneCoords(
        {
          clientX: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
          clientY: rect ? rect.top + rect.height / 2 : window.innerHeight / 2,
        },
        appState,
      );
      const created = convertToExcalidrawElements([{ type: "text", x: center.x, y: center.y, text: url, link: url }]);
      api.updateScene({ elements: [...elements, ...created], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    }

    setLinkValue("");
    setLinkError("");
    setLinkOpen(false);
  };

  const pillFails = phase === "error" || status === "error" || status === "too-large";
  const pillLabel =
    phase === "loading"
      ? "Loading board…"
      : phase === "error"
        ? "Board not loaded"
        : status === "saving"
          ? "Saving board…"
          : status === "too-large"
            ? detail
            : status === "error"
              ? detail || "Board could not be saved"
              : "Board saved to your account";

  const placeholder = (
    <div className="board-placeholder">
      {phase === "loading" ? (
        <p className="muted">Loading board…</p>
      ) : (
        <>
          <p className="muted">{detail || "This board could not be loaded."}</p>
          <button className="button" type="button" onClick={() => setLoadNonce((value) => value + 1)}>
            Try again
          </button>
        </>
      )}
    </div>
  );

  return (
    <div className="board">
      {editable && (
        <div className="board-bar">
          {linkOpen ? (
            <form className="board-link" onSubmit={applyLink}>
              <input
                ref={linkInputRef}
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={linkValue}
                onChange={(event) => {
                  setLinkValue(event.target.value);
                  setLinkError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setLinkOpen(false);
                    setLinkError("");
                  }
                }}
                placeholder="example.com/revision"
                aria-label="Link address"
                aria-invalid={linkError ? true : undefined}
              />
              <button className="button primary" type="submit">Attach</button>
              <button
                className="button ghost"
                type="button"
                onClick={() => {
                  setLinkOpen(false);
                  setLinkError("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              className="button ghost"
              type="button"
              onClick={() => {
                setLinkOpen(true);
                setLinkValue("");
                setLinkError("");
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.5.5l2.5-2.5a5 5 0 0 0-7-7l-1.4 1.4" />
                <path d="M14 11a5 5 0 0 0-7.5-.5l-2.5 2.5a5 5 0 0 0 7 7l1.4-1.4" />
              </svg>
              Add link
            </button>
          )}
          {actions}
          {status === "error" && phase === "ready" ? (
            <button className="save-pill save-pill-error save-pill-button" type="button" onClick={retrySave}>
              <span aria-hidden="true" />
              {pillLabel} — retry
            </button>
          ) : (
            <div
              className={`save-pill${pillFails ? " save-pill-error" : status === "saving" ? " save-pill-saving" : ""}`}
              role="status"
              aria-live="polite"
            >
              <span aria-hidden="true" />
              {pillLabel}
            </div>
          )}
        </div>
      )}

      {editable && linkError && (
        <p className="tiny board-link-error" role="alert">
          {linkError}
        </p>
      )}

      <div className="board-canvas" ref={canvasRef}>
        {phase === "ready" ? (
          <Excalidraw
            key={boardKey}
            theme={theme}
            viewModeEnabled={!editable}
            initialData={{
              elements: initialScene?.elements ?? [],
              appState: initialScene?.appState ?? {},
              files: initialScene?.files ?? {},
            }}
            excalidrawAPI={setApi}
            onChange={(elements, appState, files) => handleChange([elements, appState, files])}
          />
        ) : (
          placeholder
        )}
      </div>

      {editable && (
        <p className="tiny muted board-hint">
          Drop a photo onto the canvas or sketch with the toolbar. Select anything, then Add link to attach a URL.
        </p>
      )}
    </div>
  );
}
