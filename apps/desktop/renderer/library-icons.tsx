import React from "react";

const marks: Record<string,string> = {
  "first-cut":"M8 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M7 9l13 10M7 15L20 5",
  "story-direction":"M3 5h18v14H3zM9 9l6 3-6 3z",
  "quality-review":"M4 12l5 5L20 6",
  "graphic-design":"M4 4h7v7H4zM14 4h6v7h-6zM4 14h7v6H4zM14 14h6v6h-6z",
  "pack-author":"M3 17L16 4l4 4L7 21H3zM14 6l4 4",
  "learn-reference":"M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z",
  "source-material":"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  "motion-sound":"M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
  "screen-framing":"M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M8 8h8v8H8z",
  skill:"M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3",
  favorite:"M12 2l3 6.5 7 .9-5.1 5 1.3 7.1-6.2-3.4-6.2 3.4 1.3-7.1-5.1-5 7-.9z",
};
/** The mark of a skill, and the search, sound and favorite icons. */
export function LibraryIcon({name,filled=false}:{name:string;filled?:boolean}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill={filled?"currentColor":"none"} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"><path d={marks[name] || marks.skill}/></svg>;
}

const lines = {
  screen:<><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></>,
  face:<><circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 4-6 8-6s7 2 8 6"/></>,
  picture:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M4 17l5-5 4 4 3-3 4 4"/></>,
  numbers:<path d="M5 20V10M12 20V4M19 20v-7"/>,
  voice:<><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></>,
  film:<><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10 9.500l5 2.500-5 2.500z"/></>,
  pencil:<path d="M4 20h4L19 9l-4-4L4 16z"/>,
  star:<path d={marks.favorite}/>,
  copy:<><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></>,
  bin:<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>,
  swap:<path d="M4 8h14l-3-3M20 16H6l3 3"/>,
  close:<path d="M6 6l12 12M18 6L6 18"/>,
  eye:<><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.600"/></>,
  plus:<path d="M12 5v14M5 12h14"/>,
  down:<path d="M12 3v12m-5-5l5 5 5-5M4 20h16"/>,
  tick:<path d="M5 12.500l4.500 4.500L19 7.500"/>,
  open:<path d="M6 9l6 6 6-6"/>,
  shut:<path d="M6 15l6-6 6 6"/>,
  folder:<path d="M2 5h8l2 3h10v12H2z"/>,
  more:<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></g>,
};
export type LineName = keyof typeof lines;
export function Line({name,size=18,weight=1.8}:{name:LineName;size?:number;weight?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">{lines[name]}</svg>;
}

/** What people can add to "What you need". Anything else an author wrote still finds a fitting icon. */
export const NEEDS: [LineName,string][] = [["face","Talking video"],["screen","Screen recording"],["voice","Script or voice"],["picture","Pictures"],["numbers","Your numbers"],["star","Your logo"]];
const guesses: [RegExp,LineName][] = [[/logo|brand/i,"star"],[/screenshot|picture|photo|image/i,"picture"],[/screen/i,"screen"],[/talk|face|camera|yourself|on film/i,"face"],[/number|figure|data|stat|result/i,"numbers"],[/script|voice|word|sentence|story/i,"voice"],[/video|clip|recording|footage/i,"film"]];
export const needIcon = (label:string):LineName => guesses.find(([r])=>r.test(label))?.[1] ?? "pencil";

/** The coral circle: this is on your computer. */
export const DoneMark=()=><span className="lib-done" role="img" aria-label="Downloaded" title="Downloaded"><Line name="tick" size={12} weight={3.4}/></span>;
