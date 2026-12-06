#!/usr/bin/env python3
"""e-Stat から国勢調査 小地域集計の人口 CSV と 2020年境界シェープファイルをダウンロードする。

使い方:
    python3 scripts/download.py            # 全国（01〜47）
    python3 scripts/download.py 30         # 和歌山県だけ
    python3 scripts/download.py 13 14 30   # 複数

保存先は data/raw/（git 管理外）。取得済みのファイルは再取得しない。
"""
import html
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"

ESTAT = "https://www.e-stat.go.jp"
# 統計GIS「男女別人口総数及び世帯総数」の統計表 ID（2010/2015/2020）
GIS_STATS_IDS = {2010: "T000572", 2015: "T000848", 2020: "T001082"}
# 2020年 小地域（町丁・字等）境界, 世界測地系(JGD2011) 緯度経度, シェープファイル
BOUNDARY_URL = (ESTAT + "/gis/statmap-search/data?dlserveyId=A002005212020&code={pref}"
                "&coordSys=1&format=shape&downloadType=5&datum=2011")
# 2025年の小地域集計は統計GISにまだ無く、「統計表（ファイル）」側にある:
#   令和7年国勢調査 > 小地域集計 > 人口等基本集計に関する集計 > 都道府県 > 第1-2表 男女別人口及び世帯数－町丁・字等
FILES_2025_TOP = ESTAT + "/stat-search/files?page=1&toukei=00200521&tstat=000001230925"
SMALL_AREA_2025_TCLASS2 = "000001250569"
TABLE_2025_TITLE = "男女別人口及び世帯数－町丁・字等"

UA = {"User-Agent": "japan-population-map data builder"}


def fetch(url: str) -> bytes:
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if attempt == 4:
                raise
            wait = 2 ** attempt
            print(f"  retry ({e}) in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError("unreachable")


def save(url: str, dest: Path, check_zip: bool = False) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    data = fetch(url)
    if check_zip and not data.startswith(b"PK"):
        raise RuntimeError(f"zip ではない応答: {url}")
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(data)
    tmp.rename(dest)
    print(f"  saved {dest.relative_to(ROOT)} ({len(data):,} bytes)")


def pref_pages_2025() -> dict[str, str]:
    """都道府県コード -> 2025年 小地域集計の都道府県別一覧ページ URL"""
    s = fetch(FILES_2025_TOP).decode("utf-8")
    out = {}
    for m in re.finditer(r'href="(/stat-search/files\?[^"]*tclass3=\d+[^"]*)"[^>]*>(.*?)</a>', s, re.S):
        text = re.sub(r"<[^>]+>", " ", m.group(2))
        mm = re.search(r"(\d{2})：", text)
        if mm and f"tclass2={SMALL_AREA_2025_TCLASS2}" in m.group(1):
            out[mm.group(1)] = ESTAT + html.unescape(m.group(1))
    return out


def stat_inf_id_2025(page_url: str) -> str:
    s = fetch(page_url).decode("utf-8")
    for row in re.findall(r'<article class="stat-dataset_list-item".*?</article>', s, re.S):
        text = re.sub(r"\s+", "", re.sub(r"<[^>]+>", " ", row))
        if TABLE_2025_TITLE in text and "基本単位区" not in text:
            m = re.search(r"statInfId=(\d+)&(?:amp;)?fileKind=1", row)
            if m:
                return m.group(1)
    raise RuntimeError(f"第1-2表が見つからない: {page_url}")


def main() -> None:
    prefs = sys.argv[1:] or [f"{i:02d}" for i in range(1, 48)]
    pages = None
    for pref in prefs:
        print(f"[{pref}]")
        save(BOUNDARY_URL.format(pref=pref), RAW / "boundary2020" / f"{pref}.zip", check_zip=True)
        for year, sid in GIS_STATS_IDS.items():
            url = f"{ESTAT}/gis/statmap-search/data?statsId={sid}&code={pref}&downloadType=2"
            save(url, RAW / f"pop{year}" / f"{pref}.zip", check_zip=True)
        dest = RAW / "pop2025" / f"{pref}.csv"
        if not dest.exists():
            if pages is None:
                pages = pref_pages_2025()
            sid = stat_inf_id_2025(pages[pref])
            save(f"{ESTAT}/stat-search/file-download?statInfId={sid}&fileKind=1", dest)


if __name__ == "__main__":
    main()
