"use client";

import { useEffect, useMemo, useState } from "react";
import { FADE_STEPS, RATE_BINS, YEARS, formatRate, isFuture, type Mode, type Year } from "@/lib/style";

/** public/data/units/<市区町村>.json の 1行: [id, 名前, 2010, 2015, 2020, 2025年の人口, 範囲] */
export type UnitRow = [
  number,
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  [number, number, number, number],
];

const cache = new Map<string, Promise<UnitRow[]>>();
export function loadUnits(city: string): Promise<UnitRow[]> {
  let p = cache.get(city);
  if (!p) {
    p = fetch(`/data/units/${city}.json`).then((r) => (r.ok ? r.json() : []));
    cache.set(city, p);
  }
  return p;
}

const popOf = (r: UnitRow, y: Year) => {
  const i = (YEARS as readonly Year[]).indexOf(y);
  return i < 0 ? null : (r[2 + i] as number | null);
};
const SMALL = FADE_STEPS[FADE_STEPS.length - 1].below;
const MAX_CITIES = 20;
const PAGE = 30;

function rateColor(rate: number) {
  let c = RATE_BINS[0].color;
  for (const b of RATE_BINS) if (b.min != null && rate >= b.min) c = b.color;
  return c;
}

/** 選んだ市区町村の地区を増減率（人口表示では人口）の順に並べる。押すとその地区へ移動する */
export default function Ranking({
  cities,
  cityName,
  mode,
  yearA,
  yearB,
  popYear,
  hideSmall,
  onPick,
}: {
  cities: string[];
  cityName: (code: string) => string;
  mode: Mode;
  yearA: Year;
  yearB: Year;
  popYear: Year;
  hideSmall: boolean;
  onPick: (city: string, row: UnitRow) => void;
}) {
  const [rows, setRows] = useState<{ city: string; row: UnitRow }[]>([]);
  const [desc, setDesc] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const key = cities.slice(0, MAX_CITIES).join(",");

  useEffect(() => {
    let alive = true;
    const list = key ? key.split(",") : [];
    Promise.all(list.map((c) => loadUnits(c).then((rs) => rs.map((row) => ({ city: c, row }))))).then((all) => {
      if (alive) setRows(all.flat());
    });
    return () => {
      alive = false;
    };
  }, [key]);

  useEffect(() => setShown(PAGE), [key, mode, yearA, yearB, popYear, desc, hideSmall]);

  const sorted = useMemo(() => {
    const items = rows
      .map(({ city, row }) => {
        if (mode === "pop") {
          const v = popOf(row, popYear);
          return v == null ? null : { city, row, value: v };
        }
        const a = popOf(row, yearA);
        const b = popOf(row, yearB);
        if (a == null || b == null || a === 0) return null;
        if (hideSmall && Math.max(a, b) < SMALL) return null;
        return { city, row, value: (b - a) / a };
      })
      .filter((x): x is { city: string; row: UnitRow; value: number } => x != null);
    items.sort((x, y) => (desc ? y.value - x.value : x.value - y.value));
    return items;
  }, [rows, mode, yearA, yearB, popYear, desc, hideSmall]);

  if (!key) return null;
  if (mode === "rate" ? isFuture(yearA) || isFuture(yearB) : isFuture(popYear))
    return (
      <div className="ranking">
        <p className="hint">2030年以降の推計は市区町村ごとだけなので、地区のランキングは出せません</p>
      </div>
    );
  const multi = cities.length > 1;
  return (
    <div className="ranking">
      <div className="ranking-head">
        <span>地区の{mode === "rate" ? "増減率" : "人口"}ランキング</span>
        <div className="ranking-order">
          <button className={!desc ? "on" : ""} onClick={() => setDesc(false)}>
            {mode === "rate" ? "減った順" : "少ない順"}
          </button>
          <button className={desc ? "on" : ""} onClick={() => setDesc(true)}>
            {mode === "rate" ? "増えた順" : "多い順"}
          </button>
        </div>
      </div>
      {mode === "rate" && hideSmall && <p className="hint">人口{SMALL}人未満の地区は除いています</p>}
      {cities.length > MAX_CITIES && <p className="hint">最初の{MAX_CITIES}市区町村だけ並べています</p>}
      <ol>
        {sorted.slice(0, shown).map(({ city, row, value }, i) => (
          <li key={row[0]}>
            <button onClick={() => onPick(city, row)}>
              <span className="rk-no">{i + 1}</span>
              {mode === "rate" && <span className="swatch" style={{ background: rateColor(value) }} />}
              <span className="rk-name">
                {row[1] || "（名称なし）"}
                {multi && <small>{cityName(city)}</small>}
              </span>
              <span className="rk-val">
                {mode === "rate"
                  ? formatRate(popOf(row, yearA) ?? undefined, popOf(row, yearB) ?? undefined)
                  : `${value.toLocaleString("ja-JP")}人`}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {sorted.length > shown && (
        <button className="ranking-more" onClick={() => setShown((n) => n + PAGE)}>
          もっと見る（残り {sorted.length - shown}）
        </button>
      )}
      {sorted.length === 0 && <p className="hint">表示できる地区がありません</p>}
    </div>
  );
}
