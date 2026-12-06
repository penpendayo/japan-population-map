"use client";

import * as maplibregl from "maplibre-gl";
import type { FilterSpecification, MapGeoJSONFeature, StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Detail, { type DetailInfo } from "@/components/Detail";
import Ranking, { type UnitRow } from "@/components/Ranking";
import Combo, { type ComboOption } from "@/components/Combo";
import { geocodeAddress, isShortMapsUrl, parseLocation } from "@/lib/locate";
import {
  NO_DATA_COLOR,
  RATE_BINS,
  YEARS,
  ALL_YEARS,
  FUTURE_YEARS,
  isFuture,
  binFilter,
  fillColor,
  formatRate,
  popBins,
  popKey,
  unitsOpacity,
  FADE_STEPS,
  type Mode,
  type Year,
} from "@/lib/style";

type Bbox = [number, number, number, number];
type Place = { code: string; name: string; bbox: Bbox };
type Places = { prefs: Place[]; cities: Place[] };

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
      // 市区町村だけの層。z9 までのタイルを拡大して使えるよう、最大ズームを 9 にした別のソースにする
      // （将来推計の年を選んだ時は、拡大しても市区町村ごとに塗るため）
      popc: {
        type: "vector",
        tiles: [`pmtiles://${tilesUrl}/{z}/{x}/{y}`],
        minzoom: 4,
        maxzoom: 9,
        attribution: DATA_ATTRIBUTION,
      },
    },
    layers: [
      { id: "base", type: "raster", source: "base" },
      {
        id: "cities-fill",
        type: "fill",
        source: "popc",
        "source-layer": "cities",
        maxzoom: UNITS_MIN_ZOOM,
        paint: { "fill-color": NO_DATA_COLOR, "fill-opacity": 0.75 },
      },
      {
        id: "cities-line",
        type: "line",
        source: "popc",
        "source-layer": "cities",
        maxzoom: UNITS_MIN_ZOOM,
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#000",
            ["boolean", ["feature-state", "hover"], false],
            "#111",
            "rgba(80,80,80,0.5)",
          ],
          "line-width": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            3,
            ["boolean", ["feature-state", "hover"], false],
            2,
            0.4,
          ],
        },
      },
      // 薄く塗る地区に背景地図の色が透けないよう、白い下地を敷く
      {
        id: "units-under",
        type: "fill",
        source: "pop",
        "source-layer": "units",
        minzoom: UNITS_MIN_ZOOM,
        paint: { "fill-color": "#ffffff", "fill-opacity": 0.6 },
      },
      {
        id: "units-fill",
        type: "fill",
        source: "pop",
        "source-layer": "units",
        minzoom: UNITS_MIN_ZOOM,
        paint: { "fill-color": NO_DATA_COLOR, "fill-opacity": 0.8 },
      },
      {
        id: "units-line",
        type: "line",
        source: "pop",
        "source-layer": "units",
        minzoom: UNITS_MIN_ZOOM,
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#000",
            ["boolean", ["feature-state", "hover"], false],
            "#111",
            "rgba(90,90,90,0.45)",
          ],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            [
              "case",
              ["boolean", ["feature-state", "selected"], false],
              3,
              ["boolean", ["feature-state", "hover"], false],
              2.2,
              0.15,
            ],
            14,
            [
              "case",
              ["boolean", ["feature-state", "selected"], false],
              3.5,
              ["boolean", ["feature-state", "hover"], false],
              2.6,
              0.8,
            ],
          ],
        },
      },
      {
        id: "cities-outline-on-units",
        type: "line",
        source: "popc",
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
  id: number;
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
  // 増減率で人口の少ない地区を薄くする
  const [fadeSmall, setFadeSmall] = useState(true);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [detail, setDetail] = useState<DetailInfo | null>(null);
  // スマホで下から引き出す欄を開いているか
  const [sheetOpen, setSheetOpen] = useState(false);
  // マウスのある端末だけ、乗せた時の小さな表示を出す（スマホは押して詳しい欄）
  const [canHover, setCanHover] = useState(true);
  useEffect(() => setCanHover(window.matchMedia("(hover: hover)").matches), []);
  const [places, setPlaces] = useState<Places | null>(null);
  // 絞り込む都道府県（2桁）・市区町村（5桁）のコード。複数選べる
  const [areas, setAreas] = useState<string[]>([]);
  const [locText, setLocText] = useState("");
  const [locMsg, setLocMsg] = useState("");
  const markerRef = useRef<maplibregl.Marker | null>(null);

  // 選んだ地区（市区町村）は枠を太くし、詳しい欄を出す
  const selectedRef = useRef<{ sourceLayer: string; id: number } | null>(null);
  const select = useCallback((d: DetailInfo | null) => {
    const map = mapRef.current;
    const src = (layer: string) => (layer === "cities" ? "popc" : "pop");
    if (map && selectedRef.current)
      map.setFeatureState(
        { source: src(selectedRef.current.sourceLayer), ...selectedRef.current },
        { selected: false },
      );
    selectedRef.current = d ? { sourceLayer: d.layer, id: d.id } : null;
    if (map && d) map.setFeatureState({ source: src(d.layer), sourceLayer: d.layer, id: d.id }, { selected: true });
    setDetail(d);
  }, []);
  // 地図のイベントから最新の select を呼ぶため
  const selectRef = useRef(select);
  selectRef.current = select;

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
      // スマホでは出典を (i) ボタンにたたむ
      attributionControl: { compact: window.innerWidth <= 640 },
    });
    // たたんだ出典は最初から閉じておく（MapLibre は最初だけ開いて表示する）
    map.once("load", () =>
      containerRef.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"),
    );
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        fitBoundsOptions: { maxZoom: 14 },
        trackUserLocation: false,
      }),
      "top-right",
    );
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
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
        source: f.sourceLayer === "cities" ? "popc" : "pop",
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
        id: Number(f.id),
        props: f.properties as Record<string, string | number>,
      });
    };
    map.on("mousemove", onMove);
    // 押した地区（市区町村）の詳しい欄を出す。何も無い所を押したら閉じる
    map.on("click", (e) => {
      const layers = ["units-fill", "cities-fill"].filter((l) => map.getLayer(l));
      const f = map.queryRenderedFeatures(e.point, { layers })[0];
      if (!f || f.id == null) {
        selectRef.current(null);
        return;
      }
      const pr = f.properties as Record<string, string | number>;
      selectRef.current({
        layer: f.sourceLayer === "units" ? "units" : "cities",
        id: Number(f.id),
        code: String(pr.c),
        name: String(pr.n ?? ""),
        pops: (f.sourceLayer === "units" ? YEARS : ALL_YEARS).map(
          (y) => (pr[popKey(y)] as number | undefined) ?? undefined,
        ),
      });
    });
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
    map.setPaintProperty("units-fill", "fill-opacity", unitsOpacity(mode, a, b, fadeSmall));
    // 将来推計の年は市区町村だけ。拡大しても市区町村ごとに塗り、町丁・字は出さない
    const future = isFuture(a) || isFuture(b);
    map.setLayerZoomRange("cities-fill", 0, future ? 24 : UNITS_MIN_ZOOM);
    map.setLayerZoomRange("cities-line", 0, future ? 24 : UNITS_MIN_ZOOM);
    for (const id of ["units-under", "units-fill", "units-line", "cities-outline-on-units"])
      map.setLayoutProperty(id, "visibility", future ? "none" : "visible");
    // 市区町村・都道府県を選んだら、そこの地区だけ塗る（ほかは背景地図だけになる）
    const shown = areas.some((a) => a.length === 5) ? areas.filter((a) => a.length === 5) : areas;
    const conds: FilterSpecification[] = shown.map((code) =>
      code.length === 2 ? ["==", ["slice", ["get", "c"], 0, 2], code] : ["==", ["get", "c"], code],
    );
    const area: FilterSpecification | null = conds.length ? (["any", ...conds] as FilterSpecification) : null;
    // 凡例でチェックを外した区分は表示しない
    const withBins = (layer: "units" | "cities"): FilterSpecification | null => {
      const bins = binFilter(mode, a, b, layer, binVisible, noDataVisible);
      if (!bins) return area;
      return (area ? ["all", area, bins] : bins) as FilterSpecification;
    };
    const filters: Record<string, FilterSpecification | null> = {
      "units-under": withBins("units"),
      "units-fill": withBins("units"),
      "units-line": withBins("units"),
      "cities-fill": withBins("cities"),
      "cities-line": withBins("cities"),
      "cities-outline-on-units": area,
    };
    for (const [id, f] of Object.entries(filters)) {
      if (map.getLayer(id)) map.setFilter(id, f);
    }
  }, [mode, yearA, yearB, popYear, areas, binVisible, noDataVisible, fadeSmall]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // タイルの読み込み中は isStyleLoaded() が false になるが、層があれば塗りは変えられる
    applyPaint();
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
      // 広い画面では左上のパネルに隠れないよう、左を空ける
      {
        padding:
          window.innerWidth > 700
            ? { top: 40, bottom: 40, right: 60, left: 320 }
            : { top: 30, bottom: 150, left: 20, right: 50 },
        maxZoom,
        duration: 1200,
      },
    );
  }, []);

  // ---- 場所へ移動（Google マップの URL・緯度経度・住所）
  const goToLocation = useCallback(async () => {
    const map = mapRef.current;
    const q = locText.trim();
    if (!map || !q) return;
    setLocMsg("");
    let loc = parseLocation(q);
    if (!loc) {
      if (isShortMapsUrl(q)) {
        setLocMsg("短縮URLは読めません。Google マップで右クリックして出る緯度経度をコピーして貼ってください");
        return;
      }
      if (/^https?:\/\//.test(q)) {
        setLocMsg("このURLから場所を読み取れませんでした");
        return;
      }
      setLocMsg("住所を検索中…");
      try {
        loc = await geocodeAddress(q);
      } catch {
        loc = null;
      }
      if (!loc) {
        setLocMsg("見つかりませんでした");
        return;
      }
    }
    // 移動先が隠れないよう、都道府県・市区町村の絞り込みは外す
    setAreas([]);
    setLocMsg(loc.label);
    markerRef.current?.remove();
    markerRef.current = new maplibregl.Marker({ color: "#e4572e" }).setLngLat([loc.lng, loc.lat]).addTo(map);
    map.flyTo({ center: [loc.lng, loc.lat], zoom: Math.max(loc.zoom ?? 15, UNITS_MIN_ZOOM), duration: 1200 });
  }, [locText]);

  const prefs = useMemo(() => areas.filter((a) => a.length === 2), [areas]);
  const cities = useMemo(() => areas.filter((a) => a.length === 5), [areas]);
  // 都道府県の欄の候補（地方ごと）と、市区町村の欄の候補（都道府県を選んでいればその中だけ）
  const prefOptions = useMemo<ComboOption[]>(
    () =>
      (places?.prefs ?? []).map((p) => ({
        value: p.code,
        label: p.name,
        group: REGIONS.find((r) => Number(p.code) >= r.from && Number(p.code) <= r.to)?.name,
      })),
    [places],
  );
  const cityOptions = useMemo<ComboOption[]>(
    () =>
      (places?.cities ?? [])
        .filter((c) => !prefs.length || prefs.includes(c.code.slice(0, 2)))
        .map((c) => {
          const prefName = prefByCode.get(c.code.slice(0, 2))?.name ?? "";
          return { value: c.code, label: c.name, group: prefName, sub: prefs.length === 1 ? undefined : prefName };
        }),
    [places, prefs, prefByCode],
  );
  const areaName = useCallback(
    (code: string) =>
      code.length === 2
        ? (prefByCode.get(code)?.name ?? code)
        : `${cityByCode.get(code)?.name ?? code}（${prefByCode.get(code.slice(0, 2))?.name ?? ""}）`,
    [prefByCode, cityByCode],
  );

  // 選んだ地域全体が入るように移動する
  const fitAreas = useCallback(
    (codes: string[]) => {
      const boxes = codes
        .map((c) => (c.length === 2 ? prefByCode.get(c) : cityByCode.get(c))?.bbox)
        .filter(Boolean) as Bbox[];
      if (!boxes.length) return;
      flyTo([
        Math.min(...boxes.map((b) => b[0])),
        Math.min(...boxes.map((b) => b[1])),
        Math.max(...boxes.map((b) => b[2])),
        Math.max(...boxes.map((b) => b[3])),
      ]);
    },
    [prefByCode, cityByCode, flyTo],
  );
  // 市区町村を選んでいればそこだけ、無ければ選んだ都道府県を表示する
  const shownAreas = (list: string[]) => (list.some((a) => a.length === 5) ? list.filter((a) => a.length === 5) : list);
  const addArea = (code: string) => {
    // 市区町村を選んだら、その都道府県も都道府県の欄に入れる
    const next = [...areas, code];
    if (code.length === 5 && !next.includes(code.slice(0, 2))) next.push(code.slice(0, 2));
    setAreas(next);
    setLocMsg("");
    markerRef.current?.remove();
    fitAreas(shownAreas(next));
  };
  // ランキングで選んだ地区へ移動して、詳しい欄を出す
  const pickUnit = useCallback(
    (city: string, row: UnitRow) => {
      select({
        layer: "units",
        id: row[0],
        code: city,
        name: row[1],
        pops: [row[2], row[3], row[4], row[5]].map((v) => v ?? undefined),
      });
      flyTo(row[6], 13);
    },
    [flyTo, select],
  );
  const removeArea = (code: string) => {
    // 都道府県を外したら、その中の市区町村も外す
    const next = areas.filter((a) => a !== code && !(code.length === 2 && a.slice(0, 2) === code));
    setAreas(next);
    fitAreas(shownAreas(next));
  };

  // ---- 見ている状態を URL に残す（地図の位置は #ズーム/緯度/経度、それ以外は ?以降）
  const [urlRead, setUrlRead] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const year = (v: string | null) => ALL_YEARS.find((y) => String(y) === v);
    if (q.get("m") === "pop") setMode("pop");
    const a = year(q.get("a"));
    const b = year(q.get("b"));
    if (a && b && a < b) {
      setYearA(a);
      setYearB(b);
    }
    const y = year(q.get("y"));
    if (y) setPopYear(y);
    const area = q.get("area");
    if (area) setAreas(area.split(",").filter((c) => /^\d{2}$|^\d{5}$/.test(c)));
    if (q.get("fade") === "0") setFadeSmall(false);
    setUrlRead(true);
  }, []);
  useEffect(() => {
    if (!urlRead) return;
    const q = new URLSearchParams();
    if (mode === "pop") {
      q.set("m", "pop");
      q.set("y", String(popYear));
    } else {
      q.set("a", String(yearA));
      q.set("b", String(yearB));
      if (!fadeSmall) q.set("fade", "0");
    }
    if (areas.length) q.set("area", areas.join(","));
    const url = `${window.location.pathname}?${q.toString().replace(/%2C/g, ",")}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", url);
  }, [urlRead, mode, yearA, yearB, popYear, areas, fadeSmall]);

  // 増減率と人口で区分が違うので、切り替えたらチェックを全部つけ直す
  useEffect(() => {
    setBinVisible(Array(9).fill(true));
    setNoDataVisible(true);
  }, [mode]);

  const futureShown = mode === "rate" ? isFuture(yearA) || isFuture(yearB) : isFuture(popYear);
  const legendLayer: "units" | "cities" = zoom >= UNITS_MIN_ZOOM && !futureShown ? "units" : "cities";
  const legend =
    mode === "rate"
      ? RATE_BINS.map((b) => ({ color: b.color, label: b.label })).reverse()
      : popBins(legendLayer).reverse();

  const legendBody = (
    <>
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
      {mode === "rate" && !futureShown && (
        <label className="legend-item fade-toggle">
          <input type="checkbox" checked={fadeSmall} onChange={(e) => setFadeSmall(e.target.checked)} />
          人口が少ない地区（{FADE_STEPS[FADE_STEPS.length - 1].below}人未満）は薄く
        </label>
      )}
      {futureShown && (
        <p className="hint">
          2030年以降は社人研の将来推計人口（令和5年推計）で、市区町村ごとだけです。福島県の浜通り地域13市町村は推計が無いため「データなし」です。
        </p>
      )}
      {legendLayer === "cities" && !futureShown && <p className="hint">拡大すると町丁・字ごとに表示します</p>}
    </>
  );

  const title = mode === "rate" ? `増減率 ${yearA}→${yearB}年` : `人口 ${popYear}年`;

  return (
    <div className="app">
      <div ref={containerRef} className="map" />

      {/* スマホでは画面の下から引き出す形。たたんでいる間は検索欄と色の帯だけ出す */}
      <div className={`panel${sheetOpen ? " sheet-open" : ""}`}>
        <button className="sheet-handle" onClick={() => setSheetOpen((o) => !o)} aria-expanded={sheetOpen}>
          <span className="sheet-grip" />
          <span className="sheet-summary">
            {title}
            {shownAreas(areas).length > 0 &&
              `・${shownAreas(areas).length === 1 ? areaName(shownAreas(areas)[0]) : `${shownAreas(areas).length}か所`}`}
          </span>
          <span className="sheet-toggle">{sheetOpen ? "たたむ ▼" : "設定・凡例 ▲"}</span>
        </button>
        <div className="sheet-strip">
          {[...legend].reverse().map((l) => (
            <span key={l.label} style={{ background: l.color }} />
          ))}
          <small>{legend[legend.length - 1].label}</small>
          <small>{legend[0].label}</small>
        </div>
        <h1 className="sheet-extra">町丁・字別 人口増減マップ</h1>
        <p className="lead sheet-extra">国勢調査 小地域集計（2010〜2025年）＋将来推計（2030〜2050年、市区町村）</p>
        <div className="tabs sheet-extra" role="tablist">
          <button className={mode === "rate" ? "on" : ""} onClick={() => setMode("rate")}>
            増減率
          </button>
          <button className={mode === "pop" ? "on" : ""} onClick={() => setMode("pop")}>
            人口
          </button>
        </div>
        <div className="sheet-extra">
          {mode === "rate" ? (
            <>
              <YearButtons
                label="比べる年"
                value={yearA}
                onChange={(y) => {
                  setYearA(y);
                  if (y >= yearB) setYearB(ALL_YEARS.find((v) => v > y) ?? ALL_YEARS[ALL_YEARS.length - 1]);
                }}
                disabled={(y) => y === ALL_YEARS[ALL_YEARS.length - 1]}
              />
              <YearButtons
                label="→ この年まで"
                value={yearB}
                onChange={(y) => {
                  setYearB(y);
                  if (y <= yearA) setYearA([...ALL_YEARS].reverse().find((v) => v < y) ?? ALL_YEARS[0]);
                }}
                disabled={(y) => y === YEARS[0]}
              />
            </>
          ) : (
            <YearButtons label="年" value={popYear} onChange={setPopYear} />
          )}
        </div>

        <div className="search">
          <Combo
            values={prefs}
            options={prefOptions}
            placeholder="都道府県（例：和歌山）"
            onAdd={addArea}
            onRemove={removeArea}
          />
          <Combo
            values={cities}
            options={cityOptions}
            placeholder="市区町村（例：有田川町）"
            onAdd={addArea}
            onRemove={removeArea}
          />
          <form
            className="locate"
            onSubmit={(e) => {
              e.preventDefault();
              void goToLocation();
            }}
          >
            <input
              type="text"
              value={locText}
              placeholder="住所・緯度経度・GoogleマップのURL"
              onChange={(e) => setLocText(e.target.value)}
            />
            <button type="submit">移動</button>
          </form>
          {locMsg && <p className="locate-msg">{locMsg}</p>}
        </div>
        <div className="legend legend-in-sheet sheet-extra">{legendBody}</div>
        <div className="sheet-extra">
          <Ranking
            cities={cities}
            cityName={(c) => cityByCode.get(c)?.name ?? c}
            mode={mode}
            yearA={yearA}
            yearB={yearB}
            popYear={popYear}
            hideSmall={fadeSmall}
            onPick={(city, row) => {
              setSheetOpen(false);
              pickUnit(city, row);
            }}
          />
        </div>
      </div>

      <div className="legend legend-float">{legendBody}</div>

      {detail && (
        <Detail
          info={
            detail.layer === "cities" ? { ...detail, name: cityByCode.get(detail.code)?.name ?? detail.name } : detail
          }
          place={
            detail.layer === "units"
              ? `${prefByCode.get(detail.code.slice(0, 2))?.name ?? ""} ${cityByCode.get(detail.code)?.name ?? ""}`
              : (prefByCode.get(detail.code.slice(0, 2))?.name ?? "")
          }
          mode={mode}
          yearA={yearA}
          yearB={yearB}
          popYear={popYear}
          onClose={() => select(null)}
        />
      )}

      {hover && canHover && !(detail && detail.id === hover.id && detail.layer === hover.layer) && (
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

/** 年を押すだけで選ぶボタン。国勢調査の年と、将来推計（市区町村だけ）の年を 2段に分ける */
function YearButtons({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: Year;
  onChange: (y: Year) => void;
  disabled?: (y: Year) => boolean;
}) {
  const row = (years: readonly Year[], future: boolean) => (
    <div className={`years-buttons${future ? " future" : ""}`}>
      {future && <span className="years-tag">推計</span>}
      {years.map((y) => (
        <button key={y} className={y === value ? "on" : ""} disabled={disabled?.(y)} onClick={() => onChange(y)}>
          {y}
        </button>
      ))}
    </div>
  );
  return (
    <div className="years">
      <span className="years-label">{label}</span>
      {row(YEARS, false)}
      {row(FUTURE_YEARS, true)}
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
          {(info.layer === "cities"
            ? ALL_YEARS.filter((y) => !isFuture(y) || (mode === "pop" ? y === popYear : y === yearA || y === yearB))
            : YEARS
          ).map((y) => (
            <tr key={y} className={(mode === "pop" ? y === popYear : y === yearA || y === yearB) ? "sel" : ""}>
              <th>
                {y}年{isFuture(y) && "（推計）"}
              </th>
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
