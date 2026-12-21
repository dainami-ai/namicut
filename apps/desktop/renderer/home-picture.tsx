import React, { useEffect, useRef, useState } from "react";

/** A 16:9 picture fills the frame; any other shape is shown whole and centred, never cropped. */
export const pictureFit = (width: number, height: number): "fill" | "whole" =>
  width > 0 && height > 0 && Math.abs(width / height / (16 / 9) - 1) < 0.02 ? "fill" : "whole";

const ICONS = {
  record: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></>,
  import: <path d="M12 4v11m-4-4 4 4 4-4M4 15v4h16v-4" />,
  page: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></>,
};
export type ProjectKind = keyof typeof ICONS;

/**
 * The Home card picture: always a 16:9 frame on a neutral surface. No picture yet: one muted line icon for
 * the project type. The picture loads when the card scrolls into view.
 */
export function HomePicture({ id, has, kind = "record", version }: { id: string; has?: boolean; kind?: ProjectKind; version?: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState(""), [fit, setFit] = useState<"fill" | "whole" | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    setFit(null);
    setFailed(false);
    if (!has) return setSrc("");
    const url = `nami-media://thumbnail/${encodeURIComponent(id)}?v=${encodeURIComponent(version || "")}`;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setSrc(url);
      observer.disconnect();
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [id, has, version]);
  return (
    <span ref={frame} className="home-picture">
      {src && !failed ? (
        <img className={fit || "loading"} src={src} alt="" draggable={false}
          onLoad={(e) => setFit(pictureFit(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))}
          onError={() => setFailed(true)} />
      ) : (!has || failed) && (
        <svg className="home-picture-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[kind]}</svg>
      )}
    </span>
  );
}
