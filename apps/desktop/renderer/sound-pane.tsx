import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Clip, Command, Project } from "../../../packages/project-core/index";
import { denoisePercent, soundParts, type SoundChange } from "../../../packages/project-core/sound";
import { AgentLogo } from "./agents-ui";

export const NoiseIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size < 16 ? 2.6 : 2} strokeLinecap="round" aria-hidden="true">
    <path d="M3 12h.01M7 12h.01M11 5v14M15 8.500v7M19 12h.01" />
  </svg>
);
export const Speaker = ({ off }: { off: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" />{off ? <path d="m16 9.500 5 5M21 9.500l-5 5" /> : <path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11" />}
  </svg>
);
function Slide({ label, value, max, disabled, onCommit }: { label: string; value: number; max: number; disabled?: boolean; onCommit: (v: number) => unknown }) {
  const [draft, setDraft] = useState<number | null>(null), live = useRef<number | null>(null);
  useEffect(() => { setDraft(null); live.current = null; }, [value]);
  const shown = draft ?? value, set = (v: number) => { live.current = v; setDraft(v); };
  const done = () => {
    const next = live.current;
    live.current = null; setDraft(null);
    if (next !== null && next !== value) void onCommit(next);
  };
  return <>
    <input type="range" className="pc-range" aria-label={label} min={0} max={max} step={0.01} disabled={disabled} value={shown}
      style={{ "--pc-fill": shown / max } as React.CSSProperties} onChange={(e) => set(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} onPointerCancel={() => { live.current = null; setDraft(null); }} />
    <input className="sd-val" type="text" inputMode="numeric" aria-label={label + " percent"} disabled={disabled} key={Math.round(shown * 100)} defaultValue={Math.round(shown * 100) + "%"}
      onFocus={(e) => e.target.select()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") e.currentTarget.value = Math.round(value * 100) + "%"; if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
      onBlur={(e) => { const n = parseFloat(e.target.value);
        e.target.value = Math.round(value * 100) + "%";
        if (Number.isFinite(n) && Math.abs(n / 100 - value) > 0.004) void onCommit(Math.min(max, Math.max(0, n / 100))); }} />
  </>;
}
function clock(t: number, precise: boolean) {
  const s = precise ? Math.floor(t / 1e6) : Math.round(t / 1e6);
  const fraction = precise ? "." + String(Math.floor(t % 1e6 / 10000)).padStart(2, "0") : "";
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + fraction;
}

/** Poll outside the panel so a tab or selection change cannot lose a running job. */
export function useSoundJob(projectId: string | undefined, send: (method: string, args?: unknown) => Promise<any>,
  confirmed: (id: string, revision: number) => Promise<boolean>) {
  const [active, setActive] = useState<{ id?: string; stage: string }>();
  const [error, setError] = useState("");
  const sequence = useRef(0);
  useEffect(() => {
    setActive(undefined); setError("");
    return () => { sequence.current++; };
  }, [projectId]);
  async function start(revision: number, change: SoundChange) {
    const token = ++sequence.current;
    setError(""); setActive({ stage: "Checking audio" });
    const ready = projectId && await confirmed(projectId, revision);
    if (token !== sequence.current) return;
    if (!ready) {
      setActive(undefined);
      setError("The edit changed. Check the selected clips and try again.");
      return;
    }
    let job = await send("processAudio", { action: "mix", projectId, revision, ...change });
    while (token === sequence.current && (job?.state === "running" || job?.state === "queued")) {
      setActive({ id: job.id, stage: job.stage });
      await new Promise(resolve => setTimeout(resolve, 250));
      if (token !== sequence.current) return;
      job = await send("processAudio", { action: "status", jobId: job.id });
    }
    if (token !== sequence.current) return;
    setActive(undefined);
    if (job?.state === "failed") setError(job.error || "Couldn’t denoise this recording");
    if (job?.state === "ready") await send("state");
  }
  return { active, start, error, cancel: () => active?.id && send("processAudio", { action: "cancel", jobId: active.id }) };
}

export function SoundPane({ project: p, clip, picked, edit, job, onGo }: {
  project: Project; clip: Clip; picked: string[]; edit: (c: Command) => Promise<unknown>;
  job: ReturnType<typeof useSoundJob>; onGo: (c: Clip) => void;
}) {
  const amount = denoisePercent(clip), by = clip.denoise?.agent;
  const all = useMemo(() => p.clips.filter(c => c.assetId === clip.assetId && c.sourceStream !== "picture"), [p, clip.assetId]);
  const selected = new Set([clip.id, ...picked]);
  const clips = clip.assetId ? all.filter(c => selected.has(c.id)) : [clip];
  const parts = useMemo(() => soundParts(p), [p]);
  const multipleLanes = new Set(parts.map(r => r.trackId)).size > 1;
  const differs = all.some(c => denoisePercent(c) !== amount);
  const patch = (value: { volume?: number; muted?: boolean }) => {
    const commands = clips.map(c => ({ type: "patch" as const, id: c.id, value }));
    return edit(commands.length === 1 ? commands[0] : { type: "batch", commands });
  };
  const mix = (list: Clip[], denoise: number) =>
    job.start(p.revision, { clipIds: list.map(c => c.id), denoise });
  const busy = !!job.active;
  return (
    <div className="sd">
      <div className="sd-row">
        <button type="button" className={"sd-ic" + (clip.muted ? "" : " on")} aria-pressed={!clip.muted} aria-label="Volume"
          data-tip={clip.muted ? "Unmute" : "Mute"} disabled={busy}
          onClick={() => void patch({ muted: !clip.muted })}><Speaker off={clip.muted} /></button>
        <span className="sd-name">Volume</span>
        <Slide label="Volume" value={clip.volume} max={Math.max(2, clip.volume)} disabled={clip.muted || busy} onCommit={volume => patch({ volume })} />
      </div>
      {clip.assetId && <div className="sd-row">
        <button type="button" className={"sd-ic" + (busy || amount ? " on" : "")} aria-pressed={!!amount} aria-label="Remove noise"
          data-tip={amount ? "Turn off denoise" : "Turn on denoise"} data-more={by || (clip.denoise ? "You" : undefined)}
          disabled={clip.muted || busy} onClick={() => void mix(clips, amount ? 0 : clip.denoise?.percent ?? 60)}>
          <NoiseIcon />{by && <AgentLogo name={by} />}
        </button>
        <span className="sd-name">Denoise</span>
        {job.active ? <>
          <progress className="sd-progress" aria-label={job.active.stage} data-tip={job.active.stage} />
          <button type="button" className="sd-x" aria-label="Stop" disabled={!job.active.id || job.active.stage === "saving"}
            data-tip="Stop" onClick={() => void job.cancel()}>×</button>
        </> : <Slide label="Remove noise" value={amount / 100} max={1} disabled={clip.muted}
          onCommit={a => mix(clips, Math.round(a * 100))} />}
      </div>}
      {job.error && <div role="alert" className="sd-error">{job.error}</div>}
      {clip.assetId && differs && !busy && !clip.muted &&
        <button type="button" className="sd-all" data-tip="Apply denoise to this recording and keep each clip’s volume"
          onClick={() => void mix(all, amount)}>Apply to all clips</button>}
      {!!parts.length && <div className="sd-parts" aria-label="Whole video">
        <div className="sd-part head"><b>Whole video</b><Speaker off={false} /><NoiseIcon size={15} /></div>
        {parts.map(r => {
          const track = p.tracks.find(t => t.id === r.trackId)?.name;
          const precise = r.end - r.start < 1e6;
          const time = clock(r.start, precise) + " – " + clock(r.end, precise);
          const noise = r.denoise ? r.denoise + "%" : "Off";
          const source = [multipleLanes ? track : "", r.processed].filter(Boolean).join(" · ");
          return <button type="button" key={r.clipIds[0]} className={"sd-part" + (r.clipIds.includes(clip.id) ? " now" : "")}
            data-tip={[track, r.processed, r.agent].filter(Boolean).join(" · ")}
            onClick={() => onGo(p.clips.find(c => c.id === r.clipIds[0])!)}>
            <span>{source && <small>{source}</small>}{time}</span>
            <span className={r.muted ? "none" : ""}>{r.muted ? "Off" : Math.round(r.volume * 100) + "%"}</span>
            <span className={noise === "Off" ? "none" : ""}>{noise}</span>
          </button>;
        })}
      </div>}
    </div>
  );
}
