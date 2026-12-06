#!/usr/bin/env python3
"""市区町村の地物に、社人研「日本の地域別将来推計人口（令和5年推計）」の 2030〜2050年の推計人口を足す。

入力:
    data/work/cities/*.geojsonl      build_data.py の出力
    data/ipss/kekkahyo1.xlsx         結果表1 総人口および指数（社人研のサイトから手で取得）
出力:
    data/work/tmp/cities.geojsonl    p30, p35, p40, p45, p50 を足したもの（build_tiles.sh が使う）

社人研の表のコードは市区町村コード（検査数字なし、先頭の 0 なし）。政令市は区ごとの行を使う。
福島県の浜通り地域 13市町村はまとめた推計しか無いので、推計を付けない。
"""
import json
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "data" / "work"
XLSX = ROOT / "data" / "ipss" / "kekkahyo1.xlsx"
FUTURE = [2030, 2035, 2040, 2045, 2050]
# 表の列: コード, 市などの別, 都道府県, 市区町村, 2020, 2025, 2030, 2035, 2040, 2045, 2050, 指数…
FIRST_YEAR_COL = 4
TABLE_YEARS = [2020, 2025, 2030, 2035, 2040, 2045, 2050]


def read_projection() -> dict[str, dict[int, int]]:
    ws = openpyxl.load_workbook(XLSX, read_only=True, data_only=True).worksheets[0]
    out: dict[str, dict[int, int]] = {}
    for row in ws.iter_rows(values_only=True):
        if not isinstance(row[0], (int, float)) or row[1] == "a":
            continue
        vals = row[FIRST_YEAR_COL:FIRST_YEAR_COL + len(TABLE_YEARS)]
        out[f"{int(row[0]):05d}"] = {y: int(v) for y, v in zip(TABLE_YEARS, vals) if v is not None}
    return out


def main() -> None:
    if not XLSX.exists():
        sys.exit(f"{XLSX} がありません（README の「将来推計人口」を参照）")
    proj = read_projection()
    (WORK / "tmp").mkdir(parents=True, exist_ok=True)
    added, missing = 0, []
    with (WORK / "tmp" / "cities.geojsonl").open("w", encoding="utf-8") as out:
        for p in sorted(WORK.joinpath("cities").glob("*.geojsonl")):
            with p.open(encoding="utf-8") as f:
                for line in f:
                    ft = json.loads(line)
                    pr = ft["properties"]
                    v = proj.get(pr["c"])
                    if v:
                        for y in FUTURE:
                            pr[f"p{y % 100}"] = v[y]
                        added += 1
                    else:
                        missing.append(f"{pr['c']} {pr.get('n', '')}")
                    out.write(json.dumps(ft, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"将来推計を付けた市区町村: {added}、付けられなかった: {len(missing)}（{', '.join(missing)}）")


if __name__ == "__main__":
    main()
