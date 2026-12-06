"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type ComboOption = { value: string; label: string; group?: string; sub?: string };

/** 文字を入れて候補を絞り込み、選ぶ入力欄。空にして確定すると選択を外す */
export default function Combo({
  value,
  options,
  placeholder,
  onSelect,
  maxItems = 200,
}: {
  value: string;
  options: ComboOption[];
  placeholder: string;
  onSelect: (value: string) => void;
  maxItems?: number;
}) {
  const selected = options.find((o) => o.value === value);
  const [text, setText] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  // blur の後で読むので、最新の値を ref に持っておく
  const latest = useRef({ text, value, label: selected?.label ?? "" });
  latest.current = { text, value, label: selected?.label ?? "" };

  // 外から選択が変わったら表示を合わせる
  useEffect(() => {
    setText(selected?.label ?? "");
  }, [selected?.label]);

  const q = text.trim();
  const filtered = useMemo(() => {
    // 選択中の名前がそのまま入っている時は全部出す
    if (!q || q === selected?.label) return options.slice(0, maxItems);
    return options.filter((o) => o.label.includes(q) || o.sub?.includes(q)).slice(0, maxItems);
  }, [options, q, selected?.label, maxItems]);

  useEffect(() => setActive(0), [q, open]);

  const choose = (o: ComboOption | undefined) => {
    setOpen(false);
    if (o) {
      setText(o.label);
      onSelect(o.value);
    } else {
      setText("");
      onSelect("");
    }
  };

  return (
    <div className="combo">
      <input
        type="text"
        value={text}
        placeholder={placeholder}
        onFocus={(e) => {
          setOpen(true);
          e.target.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() =>
          setTimeout(() => {
            setOpen(false);
            // 空にしたら選択を外す。途中まで入れて離れたら元の名前に戻す
            const l = latest.current;
            if (!l.text.trim()) {
              if (l.value) onSelect("");
            } else setText(l.label);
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
            choose(q ? filtered[active] : undefined);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            setOpen(false);
            setText(selected?.label ?? "");
          }
        }}
      />
      {text && (
        <button className="combo-clear" aria-label="選択を外す" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(undefined)}>
          ×
        </button>
      )}
      {open && filtered.length > 0 && (
        <ul className="combo-list" ref={listRef}>
          {filtered.map((o, i) => {
            const showGroup = o.group && o.group !== filtered[i - 1]?.group;
            return (
              <li key={o.value}>
                {showGroup && <div className="combo-group">{o.group}</div>}
                <button
                  className={i === active ? "active" : ""}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                >
                  {o.label}
                  {o.sub && <span>{o.sub}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
