import type { ExpressionSpecification } from "maplibre-gl";

/** 国勢調査の年（町丁・字と市区町村） */
export const YEARS = [2010, 2015, 2020, 2025] as const;
/** 社人研の将来推計の年（市区町村だけ） */
export const FUTURE_YEARS = [2030, 2035, 2040, 2045, 2050] as const;
export const ALL_YEARS = [...YEARS, ...FUTURE_YEARS] as const;
export type Year = (typeof ALL_YEARS)[number];
export const isFuture = (y: Year) => y > YEARS[YEARS.length - 1];

export type Mode = "rate" | "pop";

/** 地区・市区町村の地物に入っている人口の属性名（p10, p15, p20, p25） */
export const popKey = (y: Year) => `p${y % 100}`;

export const NO_DATA_COLOR = "#ffffff";

/** 増減率: 赤（減少）〜灰（±5%未満）〜青（増加）。灰と薄い赤・青が見分けやすいよう、灰は中間の明るさにする */
export const RATE_BINS: { min: number | null; color: string; label: string }[] = [
  { min: null, color: "#a50f15", label: "−30%以下" },
  { min: -0.3, color: "#de2d26", label: "−30〜−20%" },
  { min: -0.2, color: "#fb6a4a", label: "−20〜−10%" },
  { min: -0.1, color: "#fcae91", label: "−10〜−5%" },
  { min: -0.05, color: "#bdbdbd", label: "±5%未満" },
  { min: 0.05, color: "#9ecae1", label: "+5〜+10%" },
  { min: 0.1, color: "#6baed6", label: "+10〜+20%" },
  { min: 0.2, color: "#3182bd", label: "+20〜+30%" },
  { min: 0.3, color: "#08519c", label: "+30%以上" },
];

const BLUES = ["#f7fbff", "#deebf7", "#c6dbef", "#9ecae1", "#6baed6", "#4292c6", "#2171b5", "#08519c", "#08306b"];

/** 人口: 青の単色。地区と市区町村で桁が違うので区切りを分ける */
export const POP_BREAKS = {
  units: [50, 100, 250, 500, 1000, 2000, 3500, 5000],
  cities: [5000, 10000, 20000, 50000, 100000, 200000, 400000, 700000],
};

export function popBins(layer: "units" | "cities") {
  const b = POP_BREAKS[layer];
  const fmt = (n: number) => n.toLocaleString("ja-JP");
  return BLUES.map((color, i) => ({
    color,
    label: i === 0 ? `${fmt(b[0])}人未満` : i === b.length ? `${fmt(b[i - 1])}人以上` : `${fmt(b[i - 1])}〜${fmt(b[i])}人`,
  }));
}

export function rateExpression(a: Year, b: Year): ExpressionSpecification {
  return ["/", ["-", ["get", popKey(b)], ["get", popKey(a)]], ["get", popKey(a)]];
}

export function fillColor(mode: Mode, a: Year, b: Year, layer: "units" | "cities"): ExpressionSpecification {
  if (mode === "pop") {
    const steps: (number | string)[] = [BLUES[0]];
    POP_BREAKS[layer].forEach((v, i) => steps.push(v, BLUES[i + 1]));
    return [
      "case",
      ["has", popKey(b)],
      ["step", ["get", popKey(b)], ...steps] as unknown as ExpressionSpecification,
      NO_DATA_COLOR,
    ];
  }
  const steps: (number | string)[] = [RATE_BINS[0].color];
  RATE_BINS.slice(1).forEach((bin) => steps.push(bin.min as number, bin.color));
  return [
    "case",
    ["all", ["has", popKey(a)], ["has", popKey(b)], [">", ["get", popKey(a)], 0]],
    ["step", rateExpression(a, b), ...steps] as unknown as ExpressionSpecification,
    NO_DATA_COLOR,
  ];
}

export function formatRate(from?: number, to?: number): string {
  if (from == null || to == null) return "—";
  if (from === 0) return to === 0 ? "±0%" : "—";
  const r = (to - from) / from;
  const s = (r * 100).toFixed(1);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${s.replace("-", "")}%`;
}

/** 凡例の区分ごとの条件。visible[i] が false の区分（と noData が false ならデータなし）を地図から外す */
export function binFilter(
  mode: Mode,
  a: Year,
  b: Year,
  layer: "units" | "cities",
  visible: boolean[],
  noData: boolean,
): ExpressionSpecification | null {
  const mins: (number | null)[] =
    mode === "rate" ? RATE_BINS.map((bin) => bin.min) : [null, ...POP_BREAKS[layer]];
  if (visible.slice(0, mins.length).every(Boolean) && noData) return null;
  const valid: ExpressionSpecification =
    mode === "rate"
      ? ["all", ["has", popKey(a)], ["has", popKey(b)], [">", ["get", popKey(a)], 0]]
      : ["has", popKey(b)];
  const value: ExpressionSpecification = mode === "rate" ? rateExpression(a, b) : ["get", popKey(b)];
  const conds: ExpressionSpecification[] = [];
  mins.forEach((min, i) => {
    if (!visible[i]) return;
    const max = mins[i + 1];
    const c: ExpressionSpecification[] = [valid];
    if (min != null) c.push([">=", value, min]);
    if (max != null) c.push(["<", value, max]);
    conds.push(["all", ...c] as ExpressionSpecification);
  });
  if (noData) conds.push(["!", valid]);
  if (conds.length === 0) return ["boolean", false];
  return ["any", ...conds] as ExpressionSpecification;
}

/** 増減率で、人口の少ない地区を薄くする段階（2つの年の多い方の人口がこの人数未満なら、この濃さ） */
export const FADE_STEPS: { below: number; opacity: number }[] = [
  { below: 20, opacity: 0.2 },
  { below: 50, opacity: 0.4 },
  { below: 100, opacity: 0.6 },
];
export const FULL_OPACITY = 0.8;

/** 町丁・字の塗りの濃さ。fade が true なら少人口の地区を薄くする */
export function unitsOpacity(mode: Mode, a: Year, b: Year, fade: boolean): ExpressionSpecification | number {
  if (mode !== "rate" || !fade) return FULL_OPACITY;
  const steps: number[] = [FADE_STEPS[0].opacity];
  FADE_STEPS.slice(1).forEach((s, i) => steps.push(FADE_STEPS[i].below, s.opacity));
  steps.push(FADE_STEPS[FADE_STEPS.length - 1].below, FULL_OPACITY);
  return [
    "step",
    ["max", ["coalesce", ["get", popKey(a)], 0], ["coalesce", ["get", popKey(b)], 0]],
    ...steps,
  ] as unknown as ExpressionSpecification;
}
