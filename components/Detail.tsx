"use client";

import { YEARS, formatRate, type Mode, type Year } from "@/lib/style";

export type DetailInfo = {
  layer: "units" | "cities";
  id: number;
  code: string;
  name: string;
  pops: (number | undefined)[]; // YEARS の順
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
  const pop = (y: Year) => info.pops[YEARS.indexOf(y)];
  const fmt = (n?: number) => (n == null ? "—" : `${n.toLocaleString("ja-JP")}人`);
  const sel = (y: Year) => (mode === "pop" ? y === popYear : y === yearA || y === yearB);
  return (
    <div className="detail">
      <button className="detail-close" aria-label="閉じる" onClick={onClose}>
        ×
      </button>
      <div className="tt-place">{place}</div>
      <div className="tt-name">{info.name || "（名称なし）"}</div>
      <Chart pops={info.pops} highlight={YEARS.map(sel)} />
      <table>
        <tbody>
          {YEARS.map((y, i) => (
            <tr key={y} className={sel(y) ? "sel" : ""}>
              <th>{y}年</th>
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
        {YEARS[0]}→{YEARS[YEARS.length - 1]}年：{formatRate(pop(YEARS[0]), pop(YEARS[YEARS.length - 1]))}
      </div>
    </div>
  );
}

function Chart({ pops, highlight }: { pops: (number | undefined)[]; highlight: boolean[] }) {
  const W = 256;
  const H = 96;
  const padX = 26;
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
  const x = (i: number) => padX + (i * (W - padX * 2)) / (YEARS.length - 1);
  const y = (v: number) => top + (1 - (v - y0) / (y1 - y0)) * (H - top - bottom);
  const pts = pops.map((v, i) => (v == null ? null : ([x(i), y(v)] as const)));
  // データの無い年で線を切る
  const segs: string[] = [];
  let cur: string[] = [];
  pts.forEach((p) => {
    if (p) cur.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
    else if (cur.length) {
      segs.push(cur.join(" "));
      cur = [];
    }
  });
  if (cur.length) segs.push(cur.join(" "));
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="各年の人口のグラフ">
      <line x1={padX - 10} x2={W - padX + 10} y1={H - bottom} y2={H - bottom} stroke="#ddd" />
      {segs.map((s) => (
        <polyline key={s} points={s} fill="none" stroke="#2166ac" strokeWidth={2} />
      ))}
      {pts.map(
        (p, i) =>
          p && (
            <g key={YEARS[i]}>
              <circle
                cx={p[0]}
                cy={p[1]}
                r={highlight[i] ? 4 : 3}
                fill={highlight[i] ? "#2166ac" : "#fff"}
                stroke="#2166ac"
                strokeWidth={1.5}
              />
              <text x={p[0]} y={p[1] - 7} textAnchor="middle" fontSize={10} fill="#333">
                {pops[i]!.toLocaleString("ja-JP")}
              </text>
            </g>
          ),
      )}
      {YEARS.map((yr, i) => (
        <text
          key={yr}
          x={x(i)}
          y={H - 4}
          textAnchor="middle"
          fontSize={10}
          fill={highlight[i] ? "#111" : "#888"}
          fontWeight={highlight[i] ? 700 : 400}
        >
          {yr}
        </text>
      ))}
    </svg>
  );
}
