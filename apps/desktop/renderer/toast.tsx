import React, { useEffect, useState } from "react";
import "./toast.css";

type Note = { text: string; undo?: () => void };
/** One short note at the bottom of the window. Only its own button takes a click. */
export const toast = (text: string, undo?: () => void) => { window.dispatchEvent(new CustomEvent<Note>("namicut-toast", { detail: { text, undo } })); };

export function Toast() {
  const [note, setNote] = useState<Note | null>(null);
  useEffect(() => {
    const show = (e: Event) => setNote((e as CustomEvent<Note>).detail);
    window.addEventListener("namicut-toast", show);
    return () => window.removeEventListener("namicut-toast", show);
  }, []);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), note.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [note]);
  return note && <div className="toast" role="status"><span>{note.text}</span>{note.undo && <button onClick={() => { setNote(null); note.undo!(); }}>Undo</button>}</div>;
}
