#!/usr/bin/env python3
"""data/work/stats と search から、サイトで使う索引 JSON と対応づけ結果の表を作る。

出力:
    public/data/places.json        都道府県・市区町村の名前と範囲（移動・ツールチップ用）
    public/data/search/<pref>.json 地区名検索の索引（都道府県ごと、必要になったら読み込む）
    data/match_report.md           年ごとの対応づけ結果（README に転記する）
"""
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "data" / "work"
PUB = ROOT / "public" / "data"
YEARS = ["2010", "2015", "2020", "2025"]


def main() -> None:
    PUB.joinpath("search").mkdir(parents=True, exist_ok=True)
    prefs, cities = [], []
    stats = []
    for p in sorted(WORK.joinpath("stats").glob("*.json")):
        s = json.loads(p.read_text(encoding="utf-8"))
        stats.append(s)
        bb = [min(c["bbox"][0] for c in s["cities"]), min(c["bbox"][1] for c in s["cities"]),
              max(c["bbox"][2] for c in s["cities"]), max(c["bbox"][3] for c in s["cities"])]
        prefs.append({"code": s["pref"], "name": s["pref_name"], "bbox": bb})
        cities += [{"code": c["code"], "name": c["name"], "bbox": c["bbox"]} for c in s["cities"]]
        shutil.copy(WORK / "search" / f"{s['pref']}.json", PUB / "search" / f"{s['pref']}.json")
    (PUB / "places.json").write_text(json.dumps({"prefs": prefs, "cities": cities}, ensure_ascii=False,
                                                separators=(",", ":")), encoding="utf-8")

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


if __name__ == "__main__":
    main()
