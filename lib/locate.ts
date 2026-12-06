/** 「場所へ移動」の入力を読み取る。Google マップの URL・緯度経度・住所に対応 */

export type Located = { lng: number; lat: number; zoom?: number; label: string };

const inJapan = (lat: number, lng: number) => lat > 20 && lat < 46.5 && lng > 122 && lng < 154.5;

/** Google マップの URL か、緯度経度の文字列から位置を読む（読めなければ null） */
export function parseLocation(input: string): Located | null {
  const s = input.trim().normalize("NFKC");
  if (!s) return null;

  if (/^https?:\/\//.test(s)) {
    let url: URL;
    try {
      url = new URL(s);
    } catch {
      return null;
    }
    const text = decodeURIComponent(url.pathname + url.search + url.hash);
    // 地点（ピン）の位置: !3d緯度!4d経度
    const pin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    // 表示中の範囲: /@緯度,経度,ズームz（または 〜m＝航空写真の高さ）
    const at = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)([zm])/);
    let zoom: number | undefined;
    if (at) zoom = at[4] === "z" ? Number(at[3]) : Math.max(4, Math.min(18, Math.log2(40000000 / Number(at[3]))));
    if (pin) return { lat: Number(pin[1]), lng: Number(pin[2]), zoom: zoom ?? 15, label: "Google マップの地点" };
    if (at) return { lat: Number(at[1]), lng: Number(at[2]), zoom, label: "Google マップの表示位置" };
    // ?q=緯度,経度 / ?ll=緯度,経度 / ?query=緯度,経度
    for (const key of ["q", "query", "ll", "center", "destination"]) {
      const v = url.searchParams.get(key);
      const p = v ? parseLatLng(v) : null;
      if (p) return { ...p, zoom: 15, label: "Google マップの地点" };
    }
    return null;
  }

  const p = parseLatLng(s);
  return p ? { ...p, zoom: 15, label: `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` } : null;
}

function parseLatLng(s: string): { lat: number; lng: number } | null {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  let a = Number(m[1]);
  let b = Number(m[2]);
  // 「経度, 緯度」の順で入っていたら入れ替える
  if (!inJapan(a, b) && inJapan(b, a)) [a, b] = [b, a];
  return inJapan(a, b) ? { lat: a, lng: b } : null;
}

/** 短縮 URL（maps.app.goo.gl など）はブラウザから中身を読めない */
export function isShortMapsUrl(input: string): boolean {
  return /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//.test(input.trim());
}

/** 国土地理院の住所検索で住所から位置を探す */
export async function geocodeAddress(q: string): Promise<Located | null> {
  const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q.trim())}`);
  if (!r.ok) return null;
  const list = (await r.json()) as { geometry: { coordinates: [number, number] }; properties: { title: string } }[];
  const f = list[0];
  if (!f) return null;
  const [lng, lat] = f.geometry.coordinates;
  return { lng, lat, zoom: 15, label: f.properties.title };
}
