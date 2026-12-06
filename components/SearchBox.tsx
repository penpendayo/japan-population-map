"use client";

import { useEffect, useMemo, useState } from "react";
import { parseLocation } from "@/lib/locate";

export type AreaOption = { code: string; label: string; group: string; sub?: string };

type Item = { kind: "area"; area: AreaOption } | { kind: "locate"; text: string };

/**
 * 1つの検索欄。都道府県・市区町村の名前を入れると候補を出し、選ぶと絞り込みに加える。
 * 住所・緯度経度・Google マップの URL を入れて Enter（または最後の候補）でその場所に移動する。
 */
export default function SearchBox({
  options,
  selected,
  onAdd,
  onLocate,
  maxItems = 60,
}: {
  options: AreaOption[];
  selected: string[];
  onAdd: (code: string) => void;
  onLocate: (text: string) => void;
  maxItems?: number;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const q = text.trim().normalize("NFKC");
  const items = useMemo<Item[]>(() => {
    if (!q) return options.filter((o) => o.code.length === 2).map((area) => ({ kind: "area", area }));
    // 緯度経度・URL はそれだけを出す
    if (parseLocation(q) || /^https?:\/\//.test(q)) return [{ kind: "locate", text: q }];
    const hit = options
      .filter((o) => !selected.includes(o.code) && (o.label.includes(q) || o.sub?.includes(q)))
      // 名前の先頭が一致するものを先に
      .sort((a, b) => Number(!a.label.startsWith(q)) - Number(!b.label.startsWith(q)))
      .slice(0, maxItems)
      .map((area): Item => ({ kind: "area", area }));
    return [...hit, { kind: "locate", text: q }];
  }, [options, q, selected, maxItems]);

  useEffect(() => setActive(0), [q, open]);

  const choose = (it: Item | undefined) => {
    if (!it) return;
    if (it.kind === "area") onAdd(it.area.code);
    else onLocate(it.text);
    setText("");
    setOpen(false);
  };

  return (
    <div className="combo">
      <input
        type="text"
        value={text}
        placeholder="地名・住所・緯度経度・GoogleマップのURL"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          // 日本語入力の変換中（変換を確定する Enter など）は何もしない
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, items.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (q) choose(items[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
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
      {open && items.length > 0 && (
        <ul className="combo-list">
          {items.map((it, i) => {
            const group = it.kind === "area" ? it.area.group : "場所へ移動";
            const prev = items[i - 1];
            const prevGroup = prev ? (prev.kind === "area" ? prev.area.group : "場所へ移動") : undefined;
            return (
              <li key={it.kind === "area" ? it.area.code : "locate"}>
                {group !== prevGroup && <div className="combo-group">{group}</div>}
                <button
                  className={i === active ? "active" : ""}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(it)}
                >
                  {it.kind === "area" ? (
                    <>
                      {it.area.label}
                      {it.area.sub && <span>{it.area.sub}</span>}
                    </>
                  ) : (
                    <>
                      「{it.text.length > 24 ? `${it.text.slice(0, 24)}…` : it.text}」へ移動
                      <span>住所・緯度経度・URL</span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
