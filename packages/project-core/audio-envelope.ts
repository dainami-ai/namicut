import type { Clip } from "./index";
// No value import from ./index: the audio worklet bundles this file on its own.
const seconds = (t: number) => t / 1_000_000;
export function fadeDurations(clip: Clip) {
  return { fadeIn: seconds(Math.min(clip.duration,clip.fadeIn || 0)), fadeOut: seconds(Math.min(clip.duration,clip.fadeOut || 0)) };
}
export function envelopeGain(elapsed: number, duration: number, fadeIn = 0, fadeOut = 0) {
  return Math.max(0,Math.min(1,fadeIn ? elapsed/fadeIn : 1)) * Math.max(0,Math.min(1,fadeOut ? (duration-elapsed)/fadeOut : 1));
}

/** Internal resolved envelopes use output seconds; they are derived, never persisted. */
export type GainEnvelope={offset:number;duration:number;fadeIn:number;fadeOut:number};
export type ResolvedAudioClip=Clip & {gainEnvelopes?:GainEnvelope[]};
export function resolvedGain(elapsed:number,envelopes:GainEnvelope[]=[]) {
  return envelopes.reduce((gain,e)=>gain*envelopeGain(elapsed+e.offset,e.duration,e.fadeIn,e.fadeOut),1);
}
