"use client";

import { ALL_YEARS, YEARS, formatRate, isFuture, type Mode, type Year } from "@/lib/style";

export type DetailInfo = {
  layer: "units" | "cities";
  id: number;
  code: string;
  name: string;
  /** 町丁・字は YEARS の順、市区町村は ALL_YEARS（将来推計を含む）の順 */
  pops: (number | undefined)[];
};

/** 地区（市区町村）を押した時に出す詳しい欄。各年の人口を小さな折れ線グラフで見せる */
export default function Detail({
  info,
  place,
  mode,
  yearA,
  yearB,
  popYear,
  onClose,
}: {
  info: DetailInfo;
  place: string;
  mode: Mode;
  yearA: Year;
  yearB: Year;
  popYear: Year;
  onClose: () => void;
}) {
  const years: readonly Year[] = info.pops.length > YEARS.length ? ALL_YEARS : YEARS;
  const pop = (y: Year) => {
    const i = years.indexOf(y);
    return i < 0 ? undefined : info.pops[i];
  };
  const fmt = (n?: number) => (n == null ? "—" : `${n.toLocaleString("ja-JP")}人`);
  const sel = (y: Year) => (mode === "pop" ? y === popYear : y === yearA || y === yearB);
  const last = YEARS[YEARS.length - 1];
  const hasFuture = years.length > YEARS.length && info.pops.slice(YEARS.length).some((v) => v != null);
  return (
    <div className="detail">
      <button className="detail-close" aria-label="閉じる" onClick={onClose}>
        ×
      </button>
      <div className="tt-place">{place}</div>
      <div className="tt-name">{info.name || "（名称なし）"}</div>
      <Chart years={years} pops={info.pops} highlight={years.map(sel)} />
      <table>
        <tbody>
          {years.map((y, i) => (
            <tr key={y} className={`${sel(y) ? "sel" : ""}${isFuture(y) ? " future" : ""}`}>
              <th>
                {y}年{isFuture(y) && <small>推計</small>}
              </th>
              <td>{fmt(info.pops[i])}</td>
              <td className="detail-diff">{i > 0 ? formatRate(info.pops[i - 1], info.pops[i]) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tt-rate">
        増減率 {yearA}→{yearB}年：<strong>{formatRate(pop(yearA), pop(yearB))}</strong>
      </div>
      <div className="tt-rate sub">
        {YEARS[0]}→{last}年：{formatRate(pop(YEARS[0]), pop(last))}
        {hasFuture && (
          <>
            <br />
            2020→2050年（推計）：{formatRate(pop(2020), pop(2050))}
          </>
        )}
      </div>
      {hasFuture && <p className="hint">推計は社人研「日本の地域別将来推計人口（令和5年推計）」</p>}
    </div>
  );
}

function Chart({
  years,
  pops,
  highlight,
}: {
  years: readonly Year[];
  pops: (number | undefined)[];
  highlight: boolean[];
}) {
  const W = 256;
  const H = 96;
  const padX = 22;
  const top = 18;
  const bottom = 18;
  const vals = pops.filter((v): v is number => v != null);
  if (vals.length === 0) return <p className="hint">人口のデータがありません</p>;
  // 変化が見えるよう 0 からではなく、値の幅に余白を付けた範囲で描く
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.25, hi * 0.05, 1);
  const y0 = Math.max(0, lo - pad);
  const y1 = hi + pad;
  const n = years.length;
  const many = n > YEARS.length;
  const x = (i: number) => padX + (i * (W - padX * 2)) / (n - 1);
  const y = (v: number) => top + (1 - (v - y0) / (y1 - y0)) * (H - top - bottom);
  const pts = pops.map((v, i) => (v == null ? null : ([x(i), y(v)] as const)));
  // 隣り合う 2年を結ぶ線。データの無い年で切り、将来推計の区間は破線にする
  const segs = pts.slice(1).map((p, k) => {
    const q = pts[k];
    return p && q ? { from: q, to: p, future: isFuture(years[k + 1]) } : null;
  });
  // 年が多い時は、値の数字は選んだ年と端だけ出す
  const showValue = (i: number) => !many || highlight[i] || i === 0 || i === n - 1;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="各年の人口のグラフ">
      <line x1={padX - 10} x2={W - padX + 10} y1={H - bottom} y2={H - bottom} stroke="#ddd" />
      {segs.map(
        (s, k) =>
          s && (
            <line
              key={k}
              x1={s.from[0]}
              y1={s.from[1]}
              x2={s.to[0]}
              y2={s.to[1]}
              stroke={s.future ? "#8a5a00" : "#2166ac"}
              strokeWidth={2}
              strokeDasharray={s.future ? "4 3" : undefined}
            />
          ),
      )}
      {pts.map((p, i) => {
        if (!p) return null;
        const color = isFuture(years[i]) ? "#8a5a00" : "#2166ac";
        return (
          <g key={years[i]}>
            <circle
              cx={p[0]}
              cy={p[1]}
              r={highlight[i] ? 4 : 3}
              fill={highlight[i] ? color : "#fff"}
              stroke={color}
              strokeWidth={1.5}
            />
            {showValue(i) && (
              <text x={p[0]} y={p[1] - 7} textAnchor="middle" fontSize={10} fill="#333">
                {pops[i]!.toLocaleString("ja-JP")}
              </text>
            )}
          </g>
        );
      })}
      {years.map((yr, i) => (
        <text
          key={yr}
          x={x(i)}
          y={H - 4}
          textAnchor="middle"
          fontSize={many ? 8.5 : 10}
          fill={highlight[i] ? "#111" : "#888"}
          fontWeight={highlight[i] ? 700 : 400}
        >
          {many ? `'${String(yr).slice(2)}` : yr}
        </text>
      ))}
    </svg>
  );
}
