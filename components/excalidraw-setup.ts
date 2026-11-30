"use client";

/**
 * Excalidraw's side-effect prelude, imported by every component that renders the
 * canvas.
 *
 * Two things happen here, and both matter:
 *
 * 1. The stylesheet. The package does not import its own CSS, so without this
 *    the canvas renders unstyled.
 * 2. The font base path. Excalidraw fetches its handwriting fonts at runtime
 *    from `window.EXCALIDRAW_ASSET_PATH`, falling back to a public CDN when it
 *    is unset. This app's CSP only allows same-origin fonts, and the CDN would
 *    be an unnecessary third party, so the fonts are served from `public/fonts`
 *    instead (copied out of the package — see README.md).
 */
import "@excalidraw/excalidraw/index.css";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

if (typeof window !== "undefined" && window.EXCALIDRAW_ASSET_PATH === undefined) {
  window.EXCALIDRAW_ASSET_PATH = "/";
}
