"use client";

import * as maplibregl from "maplibre-gl";
import type { FilterSpecification, MapGeoJSONFeature, StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  NO_DATA_COLOR,
  RATE_BINS,
  YEARS,
  binFilter,
  fillColor,
  formatRate,
  popBins,
  popKey,
  type Mode,
  type Year,
} from "@/lib/style";

type Bbox = [number, number, number, number];
type Place = { code: string; name: string; bbox: Bbox };
type Places = { prefs: Place[]; cities: Place[] };
/** [地区名, 市区町村コード, 西, 南, 東, 北] */
type SearchRow = [string, string, number, number, number, number];
type Hit = {
  label: string;
  sub: string;
  bbox: Bbox;
  pref: string;
  city: string;
};

const UNITS_MIN_ZOOM = 9;
const BASEMAP = {
  tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
  maxzoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
};

/** 都道府県セレクターの地方区分（都道府県コードの範囲） */
const REGIONS: { name: string; from: number; to: number }[] = [
  { name: "北海道", from: 1, to: 1 },
  { name: "東北", from: 2, to: 7 },
  { name: "関東", from: 8, to: 14 },
  { name: "中部", from: 15, to: 23 },
  { name: "近畿", from: 24, to: 30 },
  { name: "中国", from: 31, to: 35 },
  { name: "四国", from: 36, to: 39 },
  { name: "九州・沖縄", from: 40, to: 47 },
];

const DATA_ATTRIBUTION =
  '出典：<a href="https://www.e-stat.go.jp/" target="_blank">e-Stat</a> 国勢調査 小地域集計・境界データ（総務省統計局）を加工して作成';

function buildStyle(tilesUrl: string): StyleSpecification {
  const bm = BASEMAP;
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: [...bm.tiles],
        tileSize: 256,
        maxzoom: bm.maxzoom,
        attribution: bm.attribution,
      },
      pop: {
        type: "vector",
        url: `pmtiles://${tilesUrl}`,
        attribution: DATA_ATTRIBUTION,
      },
    },
    layers: [
      { id: "base", type: "raster", source: "base" },
      {
        id: "cities-fill",
        type: "fill",
        source: "pop",
        "source-layer": "cities",
        maxzoom: UNITS_MIN_ZOOM,
        paint: { "fill-color": NO_DATA_COLOR, "fill-opacity": 0.75 },
      },
      {
        id: "cities-line",
        type: "line",
        source: "pop",
        "source-layer": "cities",
        maxzoom: UNITS_MIN_ZOOM,
        paint: {
          "line-color": ["case", ["boolean", ["feature-state", "hover"], false], "#111", "rgba(80,80,80,0.5)"],
          "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 2, 0.4],
        },
      },
      {
        id: "units-fill",
        type: "fill",
        source: "pop",
        "source-layer": "units",
        minzoom: UNITS_MIN_ZOOM,
        paint: { "fill-color": NO_DATA_COLOR, "fill-opacity": 0.72 },
      },
      {
        id: "units-line",
        type: "line",
        source: "pop",
        "source-layer": "units",
        minzoom: UNITS_MIN_ZOOM,
        paint: {
          "line-color": ["case", ["boolean", ["feature-state", "hover"], false], "#111", "rgba(90,90,90,0.45)"],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            ["case", ["boolean", ["feature-state", "hover"], false], 2.2, 0.15],
            14,
            ["case", ["boolean", ["feature-state", "hover"], false], 2.6, 0.8],
          ],
        },
      },
      {
        id: "cities-outline-on-units",
        type: "line",
        source: "pop",
        "source-layer": "cities",
        minzoom: UNITS_MIN_ZOOM,
        paint: { "line-color": "rgba(40,40,40,0.55)", "line-width": 1 },
      },
    ],
  };
}

type HoverInfo = {
  x: number;
  y: number;
  layer: "units" | "cities";
  props: Record<string, string | number>;
};

export default function MapApp() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hoveredRef = useRef<{
    source: string;
    sourceLayer: string;
    id: string | number;
  } | null>(null);

  const [mode, setMode] = useState<Mode>("rate");
  const [yearA, setYearA] = useState<Year>(2020);
  const [yearB, setYearB] = useState<Year>(2025);
  const [popYear, setPopYear] = useState<Year>(2025);
  const [zoom, setZoom] = useState(5);
  // 凡例のチェック（区分の番号は色の薄い・小さい方から。データなしは別）
  const [binVisible, setBinVisible] = useState<boolean[]>(() => Array(9).fill(true));
  const [noDataVisible, setNoDataVisible] = useState(true);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [places, setPlaces] = useState<Places | null>(null);
  const [pref, setPref] = useState("");
  const [city, setCity] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const searchIndex = useRef<Map<string, SearchRow[]>>(new Map());

  const prefByCode = useMemo(() => new Map((places?.prefs ?? []).map((p) => [p.code, p])), [places]);
  const cityByCode = useMemo(() => new Map((places?.cities ?? []).map((c) => [c.code, c])), [places]);

  // ---- 地図の初期化
  useEffect(() => {
    // MapLibre の worker は public/ にコピーしたものを使う（pnpm copy-worker）
    maplibregl.setWorkerUrl(`${window.location.origin}/maplibre-gl-worker.mjs`);
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    const tilesUrl = `${window.location.origin}/tiles/japan.pmtiles`;
    const map = new maplibregl.Map({
      container: containerRef.current!,
      style: buildStyle(tilesUrl),
      center: [137.5, 37.2],
      zoom: 4.6,
      minZoom: 4,
      maxZoom: 16,
      hash: true,
      attributionControl: { compact: false },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        fitBoundsOptions: { maxZoom: 14 },
        trackUserLocation: false,
      }),
      "top-right",
    );
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    map.on("zoom", () => setZoom(map.getZoom()));
    setZoom(map.getZoom());
    mapRef.current = map;

    const clearHover = () => {
      if (hoveredRef.current) map.setFeatureState(hoveredRef.current, { hover: false });
      hoveredRef.current = null;
    };
    const onMove = (e: maplibregl.MapMouseEvent) => {
      const layers = ["units-fill", "cities-fill"].filter((l) => map.getLayer(l));
      const f: MapGeoJSONFeature | undefined = map.queryRenderedFeatures(e.point, { layers })[0];
      if (!f || f.id == null) {
        clearHover();
        setHover(null);
        map.getCanvas().style.cursor = "";
        return;
      }
      const key = {
        source: "pop",
        sourceLayer: f.sourceLayer as string,
        id: f.id,
      };
      if (
        !hoveredRef.current ||
        hoveredRef.current.id !== key.id ||
        hoveredRef.current.sourceLayer !== key.sourceLayer
      ) {
        clearHover();
        map.setFeatureState(key, { hover: true });
        hoveredRef.current = key;
      }
      map.getCanvas().style.cursor = "pointer";
      setHover({
        x: e.point.x,
        y: e.point.y,
        layer: f.sourceLayer === "units" ? "units" : "cities",
        props: f.properties as Record<string, string | number>,
      });
    };
    map.on("mousemove", onMove);
    map.on("click", onMove);
    map.on("mouseout", () => {
      clearHover();
      setHover(null);
    });

    fetch("/data/places.json")
      .then((r) => r.json())
      .then((p: Places) => setPlaces(p))
      .catch(() => setPlaces({ prefs: [], cities: [] }));

    return () => {
      map.remove();
      maplibregl.removeProtocol("pmtiles");
    };
  }, []);

  // ---- 塗り分けの更新
  const applyPaint = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer("units-fill")) return;
    const a = mode === "rate" ? yearA : popYear;
    const b = mode === "rate" ? yearB : popYear;
    map.setPaintProperty("units-fill", "fill-color", fillColor(mode, a, b, "units"));
    map.setPaintProperty("cities-fill", "fill-color", fillColor(mode, a, b, "cities"));
    // 市区町村・都道府県を選んだら、そこの地区だけ塗る（ほかは背景地図だけになる）
    const area: FilterSpecification | null = city
      ? ["==", ["get", "c"], city]
      : pref
        ? ["==", ["slice", ["get", "c"], 0, 2], pref]
        : null;
    // 凡例でチェックを外した区分は表示しない
    const withBins = (layer: "units" | "cities"): FilterSpecification | null => {
      const bins = binFilter(mode, a, b, layer, binVisible, noDataVisible);
      if (!bins) return area;
      return (area ? ["all", area, bins] : bins) as FilterSpecification;
    };
    const filters: Record<string, FilterSpecification | null> = {
      "units-fill": withBins("units"),
      "units-line": withBins("units"),
      "cities-fill": withBins("cities"),
      "cities-line": withBins("cities"),
      "cities-outline-on-units": area,
    };
    for (const [id, f] of Object.entries(filters)) {
      if (map.getLayer(id)) map.setFilter(id, f);
    }
  }, [mode, yearA, yearB, popYear, pref, city, binVisible, noDataVisible]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.isStyleLoaded()) applyPaint();
    map.on("style.load", applyPaint);
    return () => {
      map.off("style.load", applyPaint);
    };
  }, [applyPaint]);

  const flyTo = useCallback((bbox: Bbox, maxZoom = 14) => {
    mapRef.current?.fitBounds(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: 40, maxZoom, duration: 1200 },
    );
  }, []);

  // ---- 地名検索
  const loadIndex = useCallback(async (codes: string[]) => {
    await Promise.all(
      codes
        .filter((c) => !searchIndex.current.has(c))
        .map(async (c) => {
          const r = await fetch(`/data/search/${c}.json`);
          if (r.ok) searchIndex.current.set(c, (await r.json()) as SearchRow[]);
        }),
    );
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q || !places) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const results: Hit[] = [];
    for (const p of places.prefs)
      if (p.name.includes(q))
        results.push({
          label: p.name,
          sub: "都道府県",
          bbox: p.bbox,
          pref: p.code,
          city: "",
        });
    for (const c of places.cities)
      if (c.name.includes(q) && (!pref || c.code.startsWith(pref)))
        results.push({
          label: c.name,
          sub: prefByCode.get(c.code.slice(0, 2))?.name ?? "",
          bbox: c.bbox,
          pref: c.code.slice(0, 2),
          city: c.code,
        });
    setHits(results.slice(0, 30));
    if (q.length < 2 && !pref) return;
    const codes = pref ? [pref] : places.prefs.map((p) => p.code);
    const timer = setTimeout(async () => {
      await loadIndex(codes);
      if (cancelled) return;
      const more: Hit[] = [];
      for (const code of codes) {
        for (const row of searchIndex.current.get(code) ?? []) {
          if (city && row[1] !== city) continue;
          if (!row[0].includes(q)) continue;
          const c = cityByCode.get(row[1]);
          more.push({
            label: row[0],
            sub: `${prefByCode.get(code)?.name ?? ""} ${c?.name ?? ""}`,
            bbox: [row[2], row[3], row[4], row[5]],
            pref: code,
            city: row[1],
          });
          if (more.length >= 50) break;
        }
        if (more.length >= 50) break;
      }
      setHits([...results, ...more].slice(0, 60));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, places, pref, city, loadIndex, prefByCode, cityByCode]);

  const citiesInPref = useMemo(
    () => (places?.cities ?? []).filter((c) => pref && c.code.startsWith(pref)),
    [places, pref],
  );

  // 増減率と人口で区分が違うので、切り替えたらチェックを全部つけ直す
  useEffect(() => {
    setBinVisible(Array(9).fill(true));
    setNoDataVisible(true);
  }, [mode]);

  const legendLayer: "units" | "cities" = zoom >= UNITS_MIN_ZOOM ? "units" : "cities";
  const legend =
    mode === "rate"
      ? RATE_BINS.map((b) => ({ color: b.color, label: b.label })).reverse()
      : popBins(legendLayer).reverse();

  return (
    <div className="app">
      <div ref={containerRef} className="map" />

      <div className="panel">
        <h1>町丁・字別 人口増減マップ</h1>
        <p className="lead">国勢調査 小地域集計（2010・2015・2020・2025年）</p>
        <div className="tabs" role="tablist">
          <button className={mode === "rate" ? "on" : ""} onClick={() => setMode("rate")}>
            増減率
          </button>
          <button className={mode === "pop" ? "on" : ""} onClick={() => setMode("pop")}>
            人口
          </button>
        </div>
        {mode === "rate" ? (
          <div className="row">
            <select value={yearA} onChange={(e) => setYearA(Number(e.target.value) as Year)}>
              {YEARS.filter((y) => y < yearB).map((y) => (
                <option key={y} value={y}>
                  {y}年
                </option>
              ))}
            </select>
            <span>→</span>
            <select value={yearB} onChange={(e) => setYearB(Number(e.target.value) as Year)}>
              {YEARS.filter((y) => y > yearA).map((y) => (
                <option key={y} value={y}>
                  {y}年
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="row">
            <select value={popYear} onChange={(e) => setPopYear(Number(e.target.value) as Year)}>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}年
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="search">
          <div className="row">
            <select
              value={pref}
              onChange={(e) => {
                setPref(e.target.value);
                setCity("");
                const p = prefByCode.get(e.target.value);
                if (p) flyTo(p.bbox);
              }}
            >
              <option value="">都道府県</option>
              {REGIONS.map((r) => (
                <optgroup key={r.name} label={r.name}>
                  {(places?.prefs ?? [])
                    .filter((p) => Number(p.code) >= r.from && Number(p.code) <= r.to)
                    .map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <select
              value={city}
              disabled={!pref}
              onChange={(e) => {
                setCity(e.target.value);
                const c = cityByCode.get(e.target.value);
                if (c) flyTo(c.bbox);
              }}
            >
              <option value="">市区町村</option>
              {citiesInPref.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <input
            type="search"
            placeholder="地名で検索（例：下津野）"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {hits.length > 0 && (
            <ul className="hits">
              {hits.map((h, i) => (
                <li key={`${h.label}-${i}`}>
                  <button
                    onClick={() => {
                      // 選んだ場所に合わせて都道府県・市区町村のセレクターも切り替える
                      setPref(h.pref);
                      setCity(h.city);
                      setQuery("");
                      setHits([]);
                      flyTo(h.bbox, 15);
                    }}
                  >
                    <strong>{h.label}</strong>
                    <span>{h.sub}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="legend">
        <div className="legend-title">
          {mode === "rate" ? `増減率（${yearA}→${yearB}年）` : `人口（${popYear}年）`}
          <span className="legend-unit">{legendLayer === "units" ? "町丁・字" : "市区町村"}</span>
        </div>
        {legend.map((l, i) => {
          const bin = legend.length - 1 - i; // 凡例は大きい方が上、区分の番号は小さい方から
          return (
            <label key={l.label} className="legend-item">
              <input
                type="checkbox"
                checked={binVisible[bin]}
                onChange={(e) => setBinVisible((v) => v.map((x, j) => (j === bin ? e.target.checked : x)))}
              />
              <span className="swatch" style={{ background: l.color }} />
              {l.label}
            </label>
          );
        })}
        <label className="legend-item">
          <input type="checkbox" checked={noDataVisible} onChange={(e) => setNoDataVisible(e.target.checked)} />
          <span className="swatch nodata" />
          データなし
        </label>
        <div className="legend-actions">
          <button
            onClick={() => {
              setBinVisible(Array(9).fill(true));
              setNoDataVisible(true);
            }}
          >
            すべて表示
          </button>
          <button
            onClick={() => {
              setBinVisible(Array(9).fill(false));
              setNoDataVisible(false);
            }}
          >
            すべて外す
          </button>
        </div>
        {legendLayer === "cities" && <p className="hint">拡大すると町丁・字ごとに表示します</p>}
      </div>

      {hover && (
        <Tooltip
          info={hover}
          prefName={prefByCode.get(String(hover.props.c).slice(0, 2))?.name ?? ""}
          cityName={cityByCode.get(String(hover.props.c))?.name ?? ""}
          mode={mode}
          yearA={yearA}
          yearB={yearB}
          popYear={popYear}
        />
      )}
    </div>
  );
}

function Tooltip({
  info,
  prefName,
  cityName,
  mode,
  yearA,
  yearB,
  popYear,
}: {
  info: HoverInfo;
  prefName: string;
  cityName: string;
  mode: Mode;
  yearA: Year;
  yearB: Year;
  popYear: Year;
}) {
  const p = info.props;
  const pop = (y: Year) => (p[popKey(y)] as number | undefined) ?? undefined;
  const fmt = (n?: number) => (n == null ? "—" : `${n.toLocaleString("ja-JP")}人`);
  const left = typeof window !== "undefined" && info.x > window.innerWidth - 300 ? info.x - 270 : info.x + 16;
  const top = typeof window !== "undefined" && info.y > window.innerHeight - 260 ? info.y - 230 : info.y + 16;
  return (
    <div className="tooltip" style={{ left, top }}>
      <div className="tt-place">
        {prefName} {info.layer === "units" ? cityName : ""}
      </div>
      <div className="tt-name">{info.layer === "units" ? p.n : cityName || p.n}</div>
      <table>
        <tbody>
          {YEARS.map((y) => (
            <tr key={y} className={(mode === "pop" ? y === popYear : y === yearA || y === yearB) ? "sel" : ""}>
              <th>{y}年</th>
              <td>{fmt(pop(y))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tt-rate">
        増減率 {yearA}→{yearB}年：
        <strong>{formatRate(pop(yearA), pop(yearB))}</strong>
      </div>
      <div className="tt-rate sub">2010→2025年：{formatRate(pop(2010), pop(2025))}</div>
    </div>
  );
}
