#!/usr/bin/env python3
"""ダウンロード済みの e-Stat データから、地図に載せる「地区」とその各年人口を作る。

使い方:
    python3 -I scripts/build_data.py            # data/raw にある全都道府県
    python3 -I scripts/build_data.py 30         # 和歌山県だけ

出力（data/work/、git 管理外）:
    units/<pref>.geojsonl   地区（町丁・字）の多角形と各年人口。1行1地物
    cities/<pref>.geojsonl  市区町村の多角形と各年人口（広域表示用）
    search/<pref>.json      地区名検索用の索引
    stats/<pref>.json       年ごとの対応づけ結果（対応できなかった件数など）

考え方:
  * 地図の形は 2020年の小地域境界を基準にする（2025年の境界は未公開のため）。
  * 基準の区画は「市区町村コード＋正規化した町丁・字名」でまとめて 1つの地区にする
    （例: 有田川町 大字下津野 の 03/04/05 の3区画 → 1地区）。水面調査区は除く。
  * 各年の人口表の「末端の行」（子の行を持たない行）を、同じキーで地区に対応づける。
    市区町村コードが変わった所は scripts/city_code_changes.csv で 2020年のコードに寄せる。
  * 秘匿地域（HTKSYORI=2）は合算先（HTKSAKI）と同じ地区にまとめる。
    ある年で 2つの地区が 1つの数字にまとめられていたら、全年でその 2地区を 1つにする
    （年ごとに範囲が違うと増減率が比べられないため）。名前の粒度が年で違う場合
    （例: 「本町」と「本町一丁目〜四丁目」）も同様にまとめる。
"""
from __future__ import annotations

import csv
import io
import json
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

import shapefile  # pyshp
from shapely.geometry import mapping, shape
from shapely.ops import unary_union
from shapely.validation import make_valid

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
WORK = ROOT / "data" / "work"
YEARS = [2010, 2015, 2020, 2025]
BASE_YEAR = 2020
WATER_HCODE = 8154  # 水面調査区
SUPPRESS_SHARE = 0.05
# 新しい字・丁目をまとめ先の大字に寄せるのは、この人数以上のときだけ（小さな新区画のために
# 大字全体を1つにまとめて細かさを失うのを避ける。寄せなかった分は「対応づけできなかった」に数える）
PARENT_MERGE_MIN_POP = 100

# ---------------------------------------------------------------- 名前の正規化

VARIANTS = str.maketrans({
    "峯": "峰", "澤": "沢", "嶋": "島", "嶌": "島", "檜": "桧", "冨": "富", "邊": "辺", "邉": "辺",
    "廣": "広", "濱": "浜", "濵": "浜", "齋": "斉", "齊": "斉", "斎": "斉", "龍": "竜", "國": "国",
    "櫻": "桜", "藏": "蔵", "瀧": "滝", "眞": "真", "淺": "浅", "會": "会", "與": "与", "惠": "恵",
    "髙": "高", "﨑": "崎", "埼": "崎", "碕": "崎", "槇": "槙", "舘": "館", "曾": "曽", "條": "条",
    "壽": "寿", "鹽": "塩", "萬": "万", "釜": "釡", "實": "実", "兒": "児", "德": "徳", "圓": "円",
    "驒": "騨", "粟": "粟", "鄕": "郷", "嵜": "崎", "栁": "柳", "猪": "猪", "祢": "禰",
    "ヶ": "ケ", "ヵ": "ケ", "ｹ": "ケ", "ゑ": "え", "ゐ": "い",
    "－": "-", "‐": "-", "−": "-", "―": "-", "ー": "ー",
})
LOOSE = str.maketrans({"が": "ケ", "ガ": "ケ", "の": "ノ", "之": "ノ", "つ": "ツ", "ッ": "ツ", "ヅ": "ズ",
                       "づ": "ズ", "ず": "ズ", "わ": "ワ", "ゝ": "", "々": ""})
KANJI_NUM = {"〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def kanji_to_int(s: str) -> int:
    if not s:
        return 0
    if "十" in s:
        a, _, b = s.partition("十")
        return (KANJI_NUM.get(a, 1) if a else 1) * 10 + (KANJI_NUM[b] if b else 0)
    n = 0
    for ch in s:
        n = n * 10 + KANJI_NUM[ch]
    return n


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKC", name or "")
    s = re.sub(r"\s+", "", s).translate(VARIANTS)
    s = re.sub(r"([〇一二三四五六七八九十]+)(丁目|丁|番町|条|地割)",
               lambda m: f"{kanji_to_int(m.group(1))}{m.group(2)}", s)
    s = re.sub(r"^(大字|字)(?=..)", "", s)
    s = re.sub(r"(?<=.)大字", "", s)
    return s


def loose(n: str) -> str:
    s = re.sub(r"\(.*?\)", "", n).translate(LOOSE)
    s = re.sub(r"(?<=.)字", "", s)
    return s


CHOME_RE = re.compile(r"^\d+(丁目|丁|番町|番|条|号|地割)?$")

# ---------------------------------------------------------------- 入力の読み込み


class Leaf:
    __slots__ = ("year", "city", "sub", "name", "pop", "hidden_to", "city_name", "parent_name")

    def __init__(self, year, city, sub, name, pop, hidden_to, city_name, parent_name=""):
        self.parent_name = parent_name  # 親の行（大字・町）の名前
        self.year, self.city, self.sub, self.name = year, city, sub, name
        self.pop, self.hidden_to, self.city_name = pop, hidden_to, city_name


def decode(b: bytes) -> str:
    """ほとんどは Shift_JIS(cp932) だが、UTF-8 のファイルも混じっている（2020年 静岡県など）"""
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp932")


def parse_pop(v: str) -> int | None:
    v = v.strip()
    if v in ("-", "", "－"):
        return 0
    if v in ("X", "x", "Ｘ", "*", "…"):
        return None
    return int(v.replace(",", ""))


def read_gis_csv(year: int, pref: str) -> list[dict]:
    """統計GIS形式（2010/2015/2020）。KEY_CODE, HYOSYO, CITYNAME, NAME, HTKSYORI, HTKSAKI, GASSAN, 人口総数, ..."""
    with zipfile.ZipFile(RAW / f"pop{year}" / f"{pref}.zip") as z:
        text = decode(z.read(z.namelist()[0]))
    rows = list(csv.reader(io.StringIO(text)))
    out = []
    for r in rows[2:]:
        if not r or not r[0]:
            continue
        code = r[0].strip()
        out.append({
            "city": code[:5], "sub": code[5:], "name": r[3].strip(), "city_name": r[2].strip(),
            "htk": r[4].strip(), "htksaki": r[5].strip(), "pop": parse_pop(r[7]),
        })
    return out


def read_2025_csv(pref: str) -> list[dict]:
    """統計表ファイル形式（2025）。行番号, 市区町村コード, 町丁字コード, 地域階層レベル, 都道府県名,
    政令市・郡・振興局名, 市区町村名, 大字・町名, 字・丁目名, 人口総数, 男, 女, 世帯数"""
    text = decode((RAW / "pop2025" / f"{pref}.csv").read_bytes())
    rows = list(csv.reader(io.StringIO(text)))
    out = []
    for r in rows:
        if len(r) < 10 or not re.fullmatch(r"\d{5}", r[1].strip()):
            continue
        sub = r[2].strip()
        if sub in ("-", ""):
            sub = ""
        name = oaza = "" if r[7].strip() == "-" else r[7].strip()
        if r[8].strip() not in ("-", ""):
            name += r[8].strip()
        out.append({"city": r[1].strip(), "sub": sub, "name": name, "city_name": r[6].strip(), "oaza": oaza,
                    "htk": "", "htksaki": "", "pop": parse_pop(r[9])})
    return out


def leaves_of(rows: list[dict], year: int) -> tuple[list[Leaf], dict[str, str]]:
    """子を持たない行だけを取り出す。秘匿先は葉のコードに展開する。"""
    by_city: dict[str, list[dict]] = defaultdict(list)
    city_names: dict[str, str] = {}
    for r in rows:
        if r["sub"]:
            by_city[r["city"]].append(r)
        else:
            city_names[r["city"]] = r["city_name"]
    leaves = []
    for city, rs in by_city.items():
        subs = [r["sub"] for r in rs]
        subset = set(subs)
        is_parent = set()
        for s in subs:
            for k in range(1, len(s)):
                if s[:k] in subset:
                    is_parent.add(s[:k])
        leaf_subs = [s for s in subs if s not in is_parent]
        for r in rs:
            if r["sub"] in is_parent:
                continue
            hidden_to = None
            if r["htk"] == "2" and r["htksaki"]:
                t = r["htksaki"]
                hidden_to = [s for s in leaf_subs if s == t or s.startswith(t)] or [t]
            parent = r.get("oaza") or next(
                (q["name"] for q in rs if q["sub"] != r["sub"] and r["sub"].startswith(q["sub"])), "")
            leaves.append(Leaf(year, city, r["sub"], r["name"], r["pop"], hidden_to,
                               city_names.get(city) or r["city_name"], parent))
    return leaves, city_names


def load_code_changes() -> dict[int, dict[str, list[str]]]:
    """year -> {その年のコード: [2020年のコード, ...]}"""
    out: dict[int, dict[str, list[str]]] = defaultdict(dict)
    p = Path(__file__).with_name("city_code_changes.csv")
    with p.open(encoding="utf-8") as f:
        for r in csv.DictReader(f):
            for y in r["years"].split():
                out[int(y)][r["code"]] = r["code2020"].split()
    return out


# ---------------------------------------------------------------- 本体


class UF:
    def __init__(self):
        self.p: dict[int, int] = {}

    def find(self, a: int) -> int:
        self.p.setdefault(a, a)
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[max(ra, rb)] = min(ra, rb)


def short_city_name(n: str) -> str:
    n = re.sub(r"^.*?郡", "", n)
    return n


def build_pref(pref: str, code_changes) -> dict:
    # ---- 基準（2020年境界）
    with zipfile.ZipFile(RAW / "boundary2020" / f"{pref}.zip") as z:
        names = z.namelist()
        get = lambda ext: io.BytesIO(z.read(next(n for n in names if n.lower().endswith(ext))))  # noqa: E731
        sf = shapefile.Reader(shp=get(".shp"), shx=get(".shx"), dbf=get(".dbf"), encoding="cp932")
        recs = sf.shapeRecords()

    unit_key_to_id: dict[tuple[str, str], int] = {}
    units: list[dict] = []  # id -> {city, name, geoms}
    city_info: dict[str, dict] = {}
    by_code: dict[str, dict[str, set[int]]] = defaultdict(lambda: defaultdict(set))
    for sr in recs:
        a = sr.record.as_dict()
        if a["HCODE"] == WATER_HCODE:
            continue
        city = a["PREF"] + a["CITY"]
        city_info.setdefault(city, {"pref_name": a["PREF_NAME"], "city_name": a["CITY_NAME"]})
        name = a["S_NAME"] or ""
        key = (city, norm(name) or f"#{a['KEY_CODE']}")  # 名前の無い区画はコードで区別
        uid = unit_key_to_id.get(key)
        if uid is None:
            uid = len(units)
            unit_key_to_id[key] = uid
            units.append({"city": city, "name": name, "geoms": []})
        g = shape(sr.shape.__geo_interface__)
        if not g.is_valid:
            g = make_valid(g)
        units[uid]["geoms"].append(g)
        by_code[city][a["KEY_CODE"][5:]].add(uid)

    by_city_name: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    by_city_loose: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for (city, n), uid in unit_key_to_id.items():
        by_city_name[city][n].append(uid)
        by_city_loose[city][loose(n)].append(uid)

    unit_norm = {uid: n for (_, n), uid in unit_key_to_id.items()}
    uf = UF()
    for uid in range(len(units)):
        uf.find(uid)

    year_pops: dict[int, dict[int, int]] = {}  # year -> {leaf idx -> } (後で集計)
    matched_leaves: dict[int, list[tuple[Leaf, list[int]]]] = {}
    stats: dict[str, dict] = {}
    city_totals: dict[int, dict[str, int]] = {y: defaultdict(int) for y in YEARS}
    city_miss: dict[int, dict[str, int]] = {y: defaultdict(int) for y in YEARS}

    for year in YEARS:
        rows = read_2025_csv(pref) if year == 2025 else read_gis_csv(year, pref)
        leaves, _ = leaves_of(rows, year)
        changes = code_changes.get(year, {})
        result: list[tuple[Leaf, list[int]]] = []
        unknown_cities = set()
        by_code_count = 0
        for lf in leaves:
            if lf.city in city_info:
                cands = [lf.city]
            elif lf.city in changes:
                cands = [c for c in changes[lf.city] if c in city_info]
            else:
                cands = []
                unknown_cities.add((lf.city, lf.city_name))
            uids = match_leaf(lf, cands, by_city_name, by_city_loose)
            if not uids and lf.parent_name and norm(lf.parent_name) != norm(lf.name):
                # この年だけ細かく分かれている（例: 2025年「那賀川町中島」、基準は「那賀川町」）→ 親の名前で
                uids = match_leaf(Leaf(year, lf.city, lf.sub, lf.parent_name, lf.pop, None, lf.city_name),
                                  cands, by_city_name, by_city_loose)
            if not uids and lf.parent_name and cands == [lf.city] and len(lf.sub) == 6 and (lf.pop or 0) >= PARENT_MERGE_MIN_POP:
                # この年に新しくできた字・丁目（例: 2025年「上八万町中山」）→ 基準の同じ大字の区画全部にまとめる
                pn = norm(lf.parent_name)
                uids = sorted({u for k, us in by_code[lf.city].items() if k[:4] == lf.sub[:4]
                               for u in us if unit_norm[u].startswith(pn)})
            if not uids and cands == [lf.city] and lf.sub:
                # 名前で見つからない（名前が空、住居表示・町名変更など）→ 同じ市区町村の同じコード
                uids = sorted({u for k, us in by_code[lf.city].items()
                               if k == lf.sub or k.startswith(lf.sub) for u in us})
                if uids:
                    by_code_count += 1
            result.append((lf, uids))
            if len(cands) == 1 and lf.pop:
                city_totals[year][cands[0]] += lf.pop
            elif uids and lf.pop:
                city_totals[year][units[uids[0]]["city"]] += lf.pop

        # 同じ年の中で 1つの数字が複数地区にまたがる → 地区をまとめる
        by_sub: dict[tuple[str, str], list[int]] = {}
        for lf, uids in result:
            by_sub[(lf.city, lf.sub)] = uids
            for u in uids[1:]:
                uf.union(uids[0], u)
        for lf, uids in result:
            if lf.hidden_to:
                group = list(uids)
                for t in lf.hidden_to:
                    group += by_sub.get((lf.city, t), [])
                for u in group[1:]:
                    uf.union(group[0], u)
        matched_leaves[year] = result

        # 対応づけの集計（秘匿で合算先が対応づいたものは成功扱い）
        total = len(result)
        pop_total = sum(lf.pop or 0 for lf, _ in result)
        miss = [(lf, u) for lf, u in result if not u and not (
            lf.hidden_to and any(by_sub.get((lf.city, t)) for t in lf.hidden_to))]
        for lf, _ in miss:
            tgt = lf.city if lf.city in city_info else (changes.get(lf.city) or [None, None])
            if isinstance(tgt, list):
                tgt = tgt[0] if len(tgt) == 1 else None
            if tgt and lf.pop:
                city_miss[year][tgt] += lf.pop
        stats[str(year)] = {
            "leaves": total,
            "unmatched": len(miss),
            "population": pop_total,
            "unmatched_population": sum(lf.pop or 0 for lf, _ in miss),
            "hidden": sum(1 for lf, _ in result if lf.hidden_to),
            "matched_by_code": by_code_count,
            "unknown_city_codes": sorted(f"{c} {n}" for c, n in unknown_cities),
            "unmatched_examples": [f"{lf.city} {lf.city_name} {lf.name} ({lf.pop})"
                                   for lf, _ in sorted(miss, key=lambda t: -(t[0].pop or 0))[:30]],
        }

    # ---- まとめた地区ごとに人口を合計
    comp_members: dict[int, list[int]] = defaultdict(list)
    for uid in range(len(units)):
        comp_members[uf.find(uid)].append(uid)
    comp_pop: dict[int, dict[int, int]] = defaultdict(dict)
    for year, result in matched_leaves.items():
        for lf, uids in result:
            if not uids:
                continue
            c = uf.find(uids[0])
            comp_pop[c][year] = comp_pop[c].get(year, 0) + (lf.pop or 0)

    # 対応づけできなかった人口が市区町村の人口の SUPPRESS_SHARE を超える年は、その市区町村の
    # 町丁・字の値を出さない（一部の区画だけ人口が欠けて、見かけの大きな増減になるのを避ける）。
    # 市区町村レベルの合計は出す。
    suppressed = {y: sorted(c for c, m in city_miss[y].items()
                            if city_totals[y].get(c) and m / city_totals[y][c] > SUPPRESS_SHARE)
                  for y in YEARS}
    for y in YEARS:
        stats[str(y)]["suppressed_cities"] = [f"{c} {city_info[c]['city_name']}" for c in suppressed[y]]

    WORK.joinpath("units").mkdir(parents=True, exist_ok=True)
    WORK.joinpath("cities").mkdir(parents=True, exist_ok=True)
    WORK.joinpath("search").mkdir(parents=True, exist_ok=True)
    WORK.joinpath("stats").mkdir(parents=True, exist_ok=True)

    city_geoms: dict[str, list] = defaultdict(list)
    search = []
    no_data = {str(y): 0 for y in YEARS}
    with (WORK / "units" / f"{pref}.geojsonl").open("w", encoding="utf-8") as fo:
        for c, members in sorted(comp_members.items()):
            geom = unary_union([g for m in members for g in units[m]["geoms"]])
            geom = make_valid(geom) if not geom.is_valid else geom
            geom = polygons_only(geom)
            if geom is None or geom.is_empty:
                continue
            city = units[members[0]]["city"]
            names = []
            for m in members:
                n = units[m]["name"] or "（名称なし）"
                if n not in names:
                    names.append(n)
            label = "・".join(names) if len(names) <= 3 else f"{'・'.join(names[:2])} ほか{len(names) - 2}地区"
            props = {"id": int(pref) * 1_000_000 + c, "c": city, "n": label}
            for y in YEARS:
                v = comp_pop[c].get(y)
                if v is not None and city not in suppressed[y]:
                    props[f"p{y % 100}"] = v
                else:
                    no_data[str(y)] += 1
            fo.write(json.dumps({"type": "Feature", "properties": props,
                                 "geometry": mapping(geom)}, ensure_ascii=False,
                                separators=(",", ":")) + "\n")
            city_geoms[city].append(geom)
            minx, miny, maxx, maxy = geom.bounds
            search.append([label, city, round(minx, 4), round(miny, 4), round(maxx, 4), round(maxy, 4)])

    cities_out = []
    with (WORK / "cities" / f"{pref}.geojsonl").open("w", encoding="utf-8") as fo:
        for city, geoms in sorted(city_geoms.items()):
            g = polygons_only(unary_union(geoms).buffer(0))
            info = city_info[city]
            props = {"id": int(city), "c": city, "n": info["city_name"]}
            for y in YEARS:
                if city_totals[y].get(city):
                    props[f"p{y % 100}"] = city_totals[y][city]
            fo.write(json.dumps({"type": "Feature", "properties": props, "geometry": mapping(g)},
                                ensure_ascii=False, separators=(",", ":")) + "\n")
            minx, miny, maxx, maxy = g.bounds
            cities_out.append({"code": city, "name": info["city_name"], "pref": pref,
                               "bbox": [round(minx, 4), round(miny, 4), round(maxx, 4), round(maxy, 4)]})

    (WORK / "search" / f"{pref}.json").write_text(json.dumps(search, ensure_ascii=False, separators=(",", ":")),
                                                  encoding="utf-8")
    pref_name = next(iter(city_info.values()))["pref_name"]
    summary = {"pref": pref, "pref_name": pref_name, "base_units": len(units),
               "display_units": len(comp_members), "no_data_units": no_data, "years": stats,
               "cities": cities_out}
    (WORK / "stats" / f"{pref}.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1),
                                                 encoding="utf-8")
    return summary


def polygons_only(g):
    if g is None or g.is_empty:
        return None
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return g
    if g.geom_type == "GeometryCollection":
        polys = [x for x in g.geoms if x.geom_type in ("Polygon", "MultiPolygon")]
        return unary_union(polys) if polys else None
    return None


def match_leaf(lf: Leaf, cands: list[str], by_name, by_loose) -> list[int]:
    if not cands:
        return []
    n = norm(lf.name)
    if not n:
        return []
    old = short_city_name(lf.city_name)
    variants = [n]
    if old and lf.city not in cands:  # 合併前の町村名が地名の頭に付いた場合
        o = norm(old)
        variants += [o + n, re.sub(r"(町|村|市)$", "", o) + n]
    # 1) そのまま / 表記ゆれ
    for table, f in ((by_name, lambda x: x), (by_loose, loose)):
        for v in variants:
            hits = [u for c in cands for u in table[c].get(f(v), [])]
            if hits:
                return hits
    # 2) 合併で町村名が頭に付いた: この年は「大字名古曽」、基準は「高野口町名古曽」
    for v in variants[:1]:
        if len(v) >= 2:
            hits = [us for c in cands for k, us in by_name[c].items()
                    if k.endswith(v) and re.search(r"(町|村|大字)$", k[: -len(v)])]
            if len(hits) == 1:
                return list(hits[0])
    # 3) 粒度違い: この年は「本町」、基準は「本町1丁目」「本町2丁目」…（「瀬崎町」→「瀬崎1丁目」も）
    for v in variants + [re.sub(r"町$", "", v) for v in variants if len(v) > 2 and v.endswith("町")]:
        hits = [u for c in cands for k, us in by_name[c].items()
                if k.startswith(v) and CHOME_RE.match(k[len(v):]) for u in us]
        if hits:
            return hits
    # 4) 粒度違い: この年は「本町1丁目」、基準は「本町」
    for v in variants:
        m = re.match(r"^(.*?)(\d+(丁目|丁|番町|番|条|号|地割)?)$", v)
        if m and m.group(1):
            hits = [u for c in cands for u in by_name[c].get(m.group(1), [])]
            if hits:
                return hits
    return []


def main() -> None:
    prefs = sys.argv[1:] or sorted(p.stem for p in (RAW / "boundary2020").glob("*.zip"))
    code_changes = load_code_changes()
    for pref in prefs:
        s = build_pref(pref, code_changes)
        msg = " ".join(f"{y}:{v['unmatched']}/{v['leaves']}" for y, v in s["years"].items())
        print(f"[{pref}] {s['pref_name']} 地区 {s['display_units']} 未対応 {msg}", flush=True)
        for y, v in s["years"].items():
            if v["unknown_city_codes"]:
                print(f"   {y} 不明な市区町村コード: {v['unknown_city_codes']}", flush=True)


if __name__ == "__main__":
    main()
