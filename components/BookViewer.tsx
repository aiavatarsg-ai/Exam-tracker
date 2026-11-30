"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import HTMLFlipBook from "react-pageflip";

// Use the matching worker from CDN.
pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

export default function BookViewer({ url }: { url: string }) {
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [isMobile, setIsMobile] = useState(false);
  const [size, setSize] = useState({ width: 520, height: 735 });
  const bookRef = useRef<{ pageFlip: () => { flipNext: () => void; flipPrev: () => void } } | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const update = () => {
      const mobile = mq.matches;
      setIsMobile(mobile);
      if (mobile) {
        const width = Math.min(360, window.innerWidth - 48);
        setSize({ width, height: Math.round(width * 1.414) });
      } else {
        const height = Math.max(420, Math.min(735, window.innerHeight - 220));
        setSize({ width: Math.round(height * 0.707), height });
      }
    };
    update();
    mq.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      mq.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const { width, height } = size;

  return (
    <div className="book-viewer">
      <Document
        file={url}
        onLoadSuccess={({ numPages }) => setNumPages(numPages)}
        loading={<div className="empty">Loading PDF…</div>}
        error={<div className="empty">Could not load this PDF.</div>}
      >
        {numPages > 0 && (
          <HTMLFlipBook
            ref={bookRef}
            width={width}
            height={height}
            size="fixed"
            minWidth={280}
            maxWidth={600}
            minHeight={360}
            maxHeight={800}
            showCover={false}
            flippingTime={700}
            usePortrait={isMobile}
            startPage={0}
            drawShadow={true}
            startZIndex={0}
            autoSize={true}
            maxShadowOpacity={1}
            mobileScrollSupport={true}
            clickEventForward={true}
            useMouseEvents={true}
            swipeDistance={30}
            showPageCorners={true}
            disableFlipByClick={false}
            style={{}}
            className="book-flip"
            onFlip={(e: { data: number }) => setPageNumber(e.data + 1)}
          >
            {Array.from({ length: numPages }, (_, i) => (
              <div key={i} className="book-page">
                <Page pageNumber={i + 1} width={width} renderTextLayer={false} renderAnnotationLayer={false} />
              </div>
            ))}
          </HTMLFlipBook>
        )}
      </Document>
      <div className="book-controls">
        <button className="button" onClick={() => bookRef.current?.pageFlip()?.flipPrev()}>◀ Prev</button>
        <span className="muted tiny">Page {pageNumber} of {numPages}</span>
        <button className="button" onClick={() => bookRef.current?.pageFlip()?.flipNext()}>Next ▶</button>
      </div>
    </div>
  );
}
