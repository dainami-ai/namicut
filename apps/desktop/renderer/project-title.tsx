import React, { useState } from "react";

export function ProjectTitle({ name, disabled, onSave }: {
  name: string;
  disabled: boolean;
  onSave: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing && !disabled) return (
    <input className="flow-title" aria-label="Project title" autoFocus maxLength={120}
      defaultValue={name} onFocus={event => event.currentTarget.select()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = name;
          event.currentTarget.blur();
        }
      }}
      onBlur={event => {
        const next = event.currentTarget.value.trim();
        setEditing(false);
        if (next && next !== name) onSave(next);
      }} />
  );
  return <button className="flow-title" title="Rename project" aria-label={`Rename project, ${name}`}
    disabled={disabled} onClick={() => setEditing(true)}>{name}</button>;
}
