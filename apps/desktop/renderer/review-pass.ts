import type { ReviewPoint } from "../../../packages/project-core/review";

export type SpeechWord = { start: number; end: number; text: string };
export type ClockSample = { seconds: number; time: number };
export type ReviewPin = ClockSample & { point: ReviewPoint };
export type PassNote = { time: number; text: string; point?: ReviewPoint };

export function wording(words: SpeechWord[]) {
  return words
    .map((w) => w.text.trim())
    .join(" ")
    .replace(/\s+([.,!?。，！？])/gu, "$1")
    .trim();
}

// Use the most recent *displayed* frame. Never interpolate across a seek,
// assume a rate or advance the timeline while playback is stalled.
export function passNotes(
  words: SpeechWord[],
  samples: ClockSample[],
  pins: ReviewPin[],
): PassNote[] {
  if (!samples.length || !words.length) return [];
  let sample = 0,
    pin = 0;
  const groups: (PassNote & { words: SpeechWord[] })[] = [];
  for (const [i, word] of words.entries()) {
    let jumped = false;
    while (samples[sample + 1]?.seconds <= word.start) {
      const here = samples[sample],
        next = samples[++sample];
      const delta = next.time - here.time;
      if (
        delta < -50000 ||
        delta > 250000 + 4000000 * (next.seconds - here.seconds)
      )
        jumped = true;
    }
    const previous = words[i - 1];
    const boundary =
      previous &&
      (jumped ||
        (word.start - previous.end >= 0.35 &&
          /[.!?。！？]$/u.test(previous.text)) ||
        (word.start - previous.end >= 0.75 &&
          (/[，,]$/u.test(previous.text) ||
            (pins[pin] &&
              pins[pin].seconds > previous.end &&
              pins[pin].seconds <= word.end))));
    // A click during a spoken instruction belongs to that phrase. Further
    // clicks begin new notes, even if the speaker didn't pause.
    const group = groups.at(-1);
    const next = pins[pin];
    const take =
      next &&
      (next.seconds <= word.start ||
        (next.seconds <= word.end && !group?.point));
    const anchor = take ? pins[pin++] : undefined;
    if (!group || (anchor && group.point) || boundary) {
      groups.push({
        time: anchor?.time ?? samples[sample].time,
        point: anchor?.point,
        text: "",
        words: [word],
      });
    } else {
      if (anchor) {
        group.time = anchor.time;
        group.point = anchor.point;
      }
      group.words.push(word);
    }
  }
  // Include late points so a final click cannot silently disappear.
  const last = groups.at(-1)!;
  if (!last.point && pins[pin]) {
    last.time = pins[pin].time;
    last.point = pins[pin++].point;
  }
  return [
    ...groups.map(({ time, point, words }) => ({
      time,
      point,
      text: wording(words),
    })),
    ...pins.slice(pin).map(({ time, point }) => ({ time, point, text: "" })),
  ];
}
