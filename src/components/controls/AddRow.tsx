import { useState } from "react";
import base from "../../styles/base.module.css";

/** A text box and a button that adds what was typed (untrimmed) and clears the box. `enter`: Enter adds too. */
export function AddRow({ placeholder, button, onAdd, canAdd, enter }: {
  placeholder: string; button: string; onAdd: (text: string) => void; canAdd?: (text: string) => boolean; enter?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const ok = draft.trim() !== "" && (!canAdd || canAdd(draft));
  const add = () => {
    if (!ok) return;
    onAdd(draft);
    setDraft("");
  };
  return (
    <div className={base.row}>
      <input
        className={base.grow} value={draft} placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={enter ? (e) => { if (e.key === "Enter") add(); } : undefined}
      />
      <button disabled={!ok} onClick={add}>{button}</button>
    </div>
  );
}
