#!/usr/bin/env python3
"""data/work/stats から、サイトで使う索引 JSON と対応づけ結果の表を作る。

出力:
    public/data/places.json        都道府県・市区町村の名前・読み・範囲（移動・検索・ツールチップ用）
    public/data/units/<市区町村コード>.json  市区町村内の地区の一覧（ランキング用）
    data/match_report.md           年ごとの対応づけ結果（README に転記する）
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "data" / "work"
PUB = ROOT / "public" / "data"
YEARS = ["2010", "2015", "2020", "2025"]


def main() -> None:
    PUB.mkdir(parents=True, exist_ok=True)
    # 読み（ひらがな）。scripts/make_kana.py で作る。都道府県は「01000」のように末尾 000
    with (ROOT / "scripts" / "place_kana.csv").open(encoding="utf-8") as f:
        kana = {r["code"]: r["kana"] for r in csv.DictReader(f)}
    prefs, cities = [], []
    stats = []
    for p in sorted(WORK.joinpath("stats").glob("*.json")):
        s = json.loads(p.read_text(encoding="utf-8"))
        stats.append(s)
        bb = [min(c["bbox"][0] for c in s["cities"]), min(c["bbox"][1] for c in s["cities"]),
              max(c["bbox"][2] for c in s["cities"]), max(c["bbox"][3] for c in s["cities"])]
        prefs.append({"code": s["pref"], "name": s["pref_name"], "kana": kana.get(s["pref"] + "000", ""), "bbox": bb})
        cities += [{"code": c["code"], "name": c["name"], "kana": kana.get(c["code"], ""), "bbox": c["bbox"]}
                   for c in s["cities"]]
    (PUB / "places.json").write_text(json.dumps({"prefs": prefs, "cities": cities}, ensure_ascii=False,
                                                separators=(",", ":")), encoding="utf-8")

    write_unit_lists()

    # ---- 対応づけ結果
    lines = ["| 年 | 人口表の末端区画 | 対応づけできなかった区画 | 割合 | その人口 | 人口に占める割合 | 地図上で値が無い地区 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for y in YEARS:
        leaves = sum(s["years"][y]["leaves"] for s in stats)
        miss = sum(s["years"][y]["unmatched"] for s in stats)
        pop = sum(s["years"][y]["population"] for s in stats)
        mpop = sum(s["years"][y]["unmatched_population"] for s in stats)
        nod = sum(s["no_data_units"][y] for s in stats)
        units = sum(s["display_units"] for s in stats)
        lines.append(f"| {y} | {leaves:,} | {miss:,} | {miss / leaves:.2%} | {mpop:,} | {mpop / pop:.3%} | "
                     f"{nod:,} / {units:,} |")
    lines += ["", "都道府県別（対応づけできなかった区画数と割合）:", "",
              "| 都道府県 | 2010 | 2015 | 2020 | 2025 |", "|---|---:|---:|---:|---:|"]
    for s in stats:
        cells = [f"{s['years'][y]['unmatched']} ({s['years'][y]['unmatched'] / s['years'][y]['leaves']:.1%})"
                 for y in YEARS]
        lines.append(f"| {s['pref']} {s['pref_name']} | " + " | ".join(cells) + " |")
    (ROOT / "data" / "match_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:6]))


def bbox_of(coords) -> list[float]:
    xs, ys = [], []
    for poly in coords:
        for ring in poly:
            for x, y in ring:
                xs.append(x)
                ys.append(y)
    return [round(min(xs), 4), round(min(ys), 4), round(max(xs), 4), round(max(ys), 4)]


def write_unit_lists() -> None:
    """市区町村ごとに、地区の [id, 名前, 2010, 2015, 2020, 2025年の人口, 範囲] の一覧を書き出す（値が無い年は null）"""
    out = PUB / "units"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.json"):
        old.unlink()
    lists: dict[str, list] = {}
    for p in sorted(WORK.joinpath("units").glob("*.geojsonl")):
        with p.open(encoding="utf-8") as f:
            for line in f:
                ft = json.loads(line)
                pr = ft["properties"]
                g = ft["geometry"]
                coords = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
                lists.setdefault(pr["c"], []).append(
                    [pr["id"], pr.get("n", ""), *[pr.get(f"p{y[2:]}") for y in YEARS], bbox_of(coords)])
    for code, rows in lists.items():
        (out / f"{code}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")),
                                          encoding="utf-8")
    print(f"地区の一覧: {len(lists)} 市区町村")


if __name__ == "__main__":
    main()
