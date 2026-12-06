"use client";

import { ALL_YEARS, YEARS, isFuture, type Year } from "@/lib/style";

const N = ALL_YEARS.length;
const LAST_CENSUS = YEARS.length - 1;

/**
 * 2010〜2050年の 1本の年表につまみを置いて年を選ぶ。
 * 増減率はつまみ 2つ（から・まで）、人口はつまみ 1つ。2030年以降（推計）は年表の色を変える。
 */
export default function YearSlider({ values, onChange }: { values: Year[]; onChange: (v: Year[]) => void }) {
  const idx = values.map((v) => ALL_YEARS.indexOf(v));
  const pct = (i: number) => (i / (N - 1)) * 100;
  const set = (k: number, i: number) => {
    const next = [...idx];
    next[k] = i;
    // から < まで を保つ
    if (next.length === 2) {
      if (k === 0 && next[0] >= next[1]) next[0] = Math.max(0, next[1] - 1);
      if (k === 1 && next[1] <= next[0]) next[1] = Math.min(N - 1, next[0] + 1);
    }
    onChange(next.map((j) => ALL_YEARS[j]));
  };
  // 年の数字を押したら、近い方のつまみをそこへ動かす
  const jump = (i: number) => {
    if (idx.length === 1) return set(0, i);
    const k = Math.abs(i - idx[0]) <= Math.abs(i - idx[1]) && i < idx[1] ? 0 : 1;
    if (k === 1 && i <= idx[0]) return onChange([ALL_YEARS[Math.max(0, i - 1)], ALL_YEARS[i === 0 ? 1 : i]]);
    set(k, i);
  };
  const lo = idx.length === 2 ? idx[0] : 0;
  const hi = idx.length === 2 ? idx[1] : idx[0];
  const future = values.some(isFuture);
  return (
    <div className="yslider">
      <div className="yslider-value">
        {values.map((v) => `${v}年`).join(" → ")}
        {future && <span className="yslider-note">推計・市区町村ごと</span>}
      </div>
      <div className="yslider-track-wrap">
        <div className="yslider-track" />
        <div
          className="yslider-future"
          style={{ left: `${pct(LAST_CENSUS + 0.5)}%`, right: 0 }}
          title="2030年以降は社人研の将来推計"
        />
        {idx.length === 2 && (
          <div className="yslider-range" style={{ left: `${pct(lo)}%`, width: `${pct(hi - lo)}%` }} />
        )}
        {idx.map((i, k) => (
          <input
            key={k}
            type="range"
            min={0}
            max={N - 1}
            step={1}
            value={i}
            aria-label={idx.length === 2 ? (k === 0 ? "比べる年" : "この年まで") : "年"}
            onChange={(e) => set(k, Number(e.target.value))}
          />
        ))}
      </div>
      <div className="yslider-labels">
        {ALL_YEARS.map((y, i) => (
          <button
            key={y}
            className={`${idx.includes(i) ? "on" : ""}${isFuture(y) ? " future" : ""}`}
            style={{ left: `${pct(i)}%` }}
            onClick={() => jump(i)}
          >
            {i === 0 || i === N - 1 || idx.includes(i) ? y : `'${String(y).slice(2)}`}
          </button>
        ))}
      </div>
    </div>
  );
}
