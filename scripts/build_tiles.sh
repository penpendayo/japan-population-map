#!/usr/bin/env bash
# data/work/ の地物から PMTiles と都道府県・市区町村の索引を作り、public/ に置く。
# 必要なもの: tippecanoe（v2.17 以降。PMTiles を直接書き出せる）, python3（openpyxl）, data/ipss/kekkahyo1.xlsx
set -euo pipefail
cd "$(dirname "$0")/.."

WORK=data/work
mkdir -p public/tiles public/data "$WORK/tmp"

cat "$WORK"/units/*.geojsonl > "$WORK/tmp/units.geojsonl"
# 市区町村には社人研の将来推計（2030〜2050年）を足す
python3 -I scripts/add_projection.py

# 市区町村（広域表示用, z4〜z9）
tippecanoe -q -f -o "$WORK/tmp/cities.pmtiles" -l cities -Z4 -z9 \
  --detect-shared-borders --no-tiny-polygon-reduction --use-attribute-for-id=id \
  "$WORK/tmp/cities.geojsonl"

# 町丁・字（z9〜z11。z11 より先は拡大表示。z12 まで作ると約90MBになり GitHub の上限 100MB に近いため）
tippecanoe -q -f -o "$WORK/tmp/units.pmtiles" -l units -Z9 -z11 \
  --detect-shared-borders --no-tiny-polygon-reduction --use-attribute-for-id=id \
  --simplification=4 --no-tile-size-limit --no-feature-limit \
  "$WORK/tmp/units.geojsonl"

tile-join -q -f --no-tile-size-limit -o public/tiles/japan.pmtiles \
  --attribution='出典：e-Stat 国勢調査 小地域集計・境界データ' \
  "$WORK/tmp/cities.pmtiles" "$WORK/tmp/units.pmtiles"

python3 -I scripts/build_index.py
ls -l public/tiles/japan.pmtiles
