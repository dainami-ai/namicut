import React, { useState } from "react";
import type { ReplaceTarget } from "../../../packages/project-core/replace-media";

type Check = {
  assetId: string; path: string; newName: string; duration: number; problems: string[];
  speech?: { score: number; offset: number; same: boolean };
};
const seconds = (us: number) => `${+(us / 1e6).toFixed(2)}s`;

/** Pick new files for the recordings behind a piece. Every piece that uses them switches in one undoable step. */
export function ReplaceSourceDialog({ targets, check, replace, close }: {
  targets: ReplaceTarget[];
  check: (assetId: string) => Promise<Check | null>;
  replace: (picks: { assetId: string; path: string }[], transcript: "carry" | "clear") => Promise<boolean>;
  close: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, Check>>({});
  const [busy, setBusy] = useState("");
  const [transcript, setTranscript] = useState<"carry" | "clear" | null>(null);
  const chosen = Object.values(picks);
  const blocked = chosen.some(c => c.problems.length);
  const mismatch = chosen.some(c => c.speech && !c.speech.same);
  const ready = chosen.length > 0 && !blocked && (!mismatch || transcript) && !busy;
  async function pick(t: ReplaceTarget) {
    setBusy(t.assetId);
    const result = await check(t.assetId);
    setBusy("");
    if (result) setPicks(v => ({ ...v, [t.assetId]: result }));
  }
  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && close()}>
      <section className="modal replace-source-modal" role="dialog" aria-modal="true" aria-labelledby="replace-source-title">
        <div className="modal-heading"><h2 id="replace-source-title">Replace footage</h2></div>
        <p className="panel-copy">Pick a new file for any recording below. Every piece that uses it switches over. Cuts, timing, layout and volume stay the same. One undo puts it back.</p>
        <div className="replace-source-rows">
          {targets.map(t => {
            const c = picks[t.assetId];
            return (
              <div className="replace-source-row" key={t.assetId}>
                <div>
                  <span className="section-label">{t.track} · {t.pieces} piece{t.pieces === 1 ? "" : "s"}</span>
                  <b>{t.name}</b>
                  {c && <span className="replace-source-new">→ {c.newName} ({seconds(c.duration)})</span>}
                  {c?.problems.map(p => <p role="alert" key={p}>{p}</p>)}
                  {c?.speech && (c.speech.same
                    ? <small>Same speech, lined up ({Math.round(c.speech.score * 100)}% match). Words and captions carry over.</small>
                    : <p role="alert">The speech doesn't line up with the old file ({Math.round(c.speech.score * 100)}% match{c.speech.offset ? `, ${seconds(Math.abs(c.speech.offset))} ${c.speech.offset > 0 ? "later" : "earlier"}` : ""}). Your cuts stay at the same times, so they may need fixing.</p>)}
                </div>
                <button disabled={!!busy} onClick={() => void pick(t)}>{busy === t.assetId ? "Checking…" : c ? "Change…" : "Choose file…"}</button>
              </div>
            );
          })}
        </div>
        {mismatch && !blocked && (
          <fieldset className="replace-source-words">
            <legend>Transcript words for the new voice</legend>
            <label><input type="radio" checked={transcript === "clear"} onChange={() => setTranscript("clear")} /> Clear words (transcribe again after)</label>
            <label><input type="radio" checked={transcript === "carry"} onChange={() => setTranscript("carry")} /> Keep the old words anyway</label>
          </fieldset>
        )}
        <div className="replace-source-actions">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!ready} onClick={async () => {
            setBusy("replace");
            const ok = await replace(chosen.map(c => ({ assetId: c.assetId, path: c.path })), transcript ?? "carry");
            setBusy("");
            if (ok) close();
          }}>{busy === "replace" ? "Replacing…" : `Replace ${chosen.length || ""} file${chosen.length === 1 ? "" : "s"}`}</button>
        </div>
      </section>
    </div>
  );
}
