"use client";

import { useEffect, useMemo, useState } from "react";

export type ComboOption = { value: string; label: string; group?: string; sub?: string };

/** 文字を入れて候補を絞り込み、選ぶ入力欄。複数選べ、選んだものは欄の下に札で並ぶ（× で外す） */
export default function Combo({
  values,
  options,
  placeholder,
  onAdd,
  onRemove,
  maxItems = 200,
}: {
  values: string[];
  options: ComboOption[];
  placeholder: string;
  onAdd: (value: string) => void;
  onRemove: (value: string) => void;
  maxItems?: number;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const q = text.trim().normalize("NFKC");
  const filtered = useMemo(
    () =>
      options
        .filter((o) => !values.includes(o.value) && (!q || o.label.includes(q) || o.sub?.includes(q)))
        .slice(0, maxItems),
    [options, values, q, maxItems],
  );

  useEffect(() => setActive(0), [q, open]);

  const choose = (o: ComboOption | undefined) => {
    if (!o) return;
    onAdd(o.value);
    setText("");
  };

  return (
    <div className="combo">
      <input
        type="text"
        value={text}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() =>
          setTimeout(() => {
            setOpen(false);
            setText("");
          }, 150)
        }
        onKeyDown={(e) => {
          // 日本語入力の変換中（変換を確定する Enter など）は何もしない
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, filtered.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (q) {
              choose(filtered[active]);
              (e.target as HTMLInputElement).blur();
            }
          } else if (e.key === "Escape") {
            setOpen(false);
            setText("");
          }
        }}
      />
      {text && (
        <button
          className="combo-clear"
          aria-label="入力を消す"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setText("")}
        >
          ×
        </button>
      )}
      {open && filtered.length > 0 && (
        <ul className="combo-list">
          {filtered.map((o, i) => {
            const showGroup = o.group && o.group !== filtered[i - 1]?.group;
            return (
              <li key={o.value}>
                {showGroup && <div className="combo-group">{o.group}</div>}
                <button
                  className={i === active ? "active" : ""}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    choose(o);
                    setOpen(false);
                  }}
                >
                  {o.label}
                  {o.sub && <span>{o.sub}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {values.length > 0 && (
        <div className="chips">
          {values.map((v) => {
            const o = options.find((x) => x.value === v);
            const label = o ? `${o.label}${o.sub ? `（${o.sub}）` : ""}` : v;
            return (
              <span key={v} className="chip">
                {label}
                <button aria-label={`${label}を外す`} onClick={() => onRemove(v)}>
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
