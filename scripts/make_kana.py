#!/usr/bin/env python3
"""都道府県・市区町村の読み（ひらがな）の表 scripts/place_kana.csv を作る。

総務省「全国地方公共団体コード」の Excel（読みのカナ付き）を使う。
    https://www.soumu.go.jp/denshijiti/code.html
地図は 2020年の市区町村なので、その後に無くなったもの（浜松市の旧 7区）は下の EXTRA で足す。
サイトの検索欄で「osaka」「おおさか」のように読みで探すために使う（build_index.py が places.json に入れる）。
"""
import csv
import io
import sys
import unicodedata
import urllib.request
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
URL = "https://www.soumu.go.jp/main_content/000925835.xlsx"  # R6.1.1 現在
OUT = ROOT / "scripts" / "place_kana.csv"

EXTRA = {
    "22131": "はままつしなかく",
    "22132": "はままつしひがしく",
    "22133": "はままつしにしく",
    "22134": "はままつしみなみく",
    "22135": "はままつしきたく",
    "22136": "はままつしはまきたく",
    "22137": "はままつしてんりゅうく",
}


def hiragana(s: str) -> str:
    s = unicodedata.normalize("NFKC", s)  # 半角カナ → 全角カナ
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def main() -> None:
    src = sys.argv[1] if len(sys.argv) > 1 else None
    data = Path(src).read_bytes() if src else urllib.request.urlopen(URL).read()
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True)
    kana: dict[str, str] = {}
    for ws in wb.worksheets:
        for row in list(ws.iter_rows(values_only=True))[1:]:
            if not row[0]:
                continue
            code = str(row[0])[:5]
            # 都道府県の行は市区町村名が空（コードは 01000 のように末尾が 000）
            kana[code] = hiragana(row[4] or row[3])
    kana.update(EXTRA)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["code", "kana"])
        for code in sorted(kana):
            w.writerow([code, kana[code]])
    print(f"{OUT}: {len(kana)} 件")


if __name__ == "__main__":
    main()
