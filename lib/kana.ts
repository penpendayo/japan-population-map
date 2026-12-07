/**
 * 読み（ひらがな）とローマ字で地名を探すための正規化。
 * 「osaka」「oosaka」「おおさか」「オオサカ」がどれも「大阪（おおさか）」に当たるよう、
 * 入力と読みの両方を同じ形のローマ字（訓令式寄り、伸ばす音は 1文字）にそろえて比べる。
 */

const KANA: Record<string, string> = {
  あ: "a",
  い: "i",
  う: "u",
  え: "e",
  お: "o",
  か: "ka",
  き: "ki",
  く: "ku",
  け: "ke",
  こ: "ko",
  さ: "sa",
  し: "si",
  す: "su",
  せ: "se",
  そ: "so",
  た: "ta",
  ち: "ti",
  つ: "tu",
  て: "te",
  と: "to",
  な: "na",
  に: "ni",
  ぬ: "nu",
  ね: "ne",
  の: "no",
  は: "ha",
  ひ: "hi",
  ふ: "hu",
  へ: "he",
  ほ: "ho",
  ま: "ma",
  み: "mi",
  む: "mu",
  め: "me",
  も: "mo",
  や: "ya",
  ゆ: "yu",
  よ: "yo",
  ら: "ra",
  り: "ri",
  る: "ru",
  れ: "re",
  ろ: "ro",
  わ: "wa",
  ゐ: "i",
  ゑ: "e",
  を: "o",
  ん: "n",
  が: "ga",
  ぎ: "gi",
  ぐ: "gu",
  げ: "ge",
  ご: "go",
  ざ: "za",
  じ: "zi",
  ず: "zu",
  ぜ: "ze",
  ぞ: "zo",
  だ: "da",
  ぢ: "zi",
  づ: "zu",
  で: "de",
  ど: "do",
  ば: "ba",
  び: "bi",
  ぶ: "bu",
  べ: "be",
  ぼ: "bo",
  ぱ: "pa",
  ぴ: "pi",
  ぷ: "pu",
  ぺ: "pe",
  ぽ: "po",
  ゔ: "bu",
  ぁ: "a",
  ぃ: "i",
  ぅ: "u",
  ぇ: "e",
  ぉ: "o",
};
const SMALL_Y: Record<string, string> = { ゃ: "a", ゅ: "u", ょ: "o" };

/** カタカナ・半角カナをひらがなにする */
export function toHiragana(s: string): string {
  return s.normalize("NFKC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** ひらがなをローマ字（訓令式寄り）にする。ひらがな以外はそのまま */
function hiraganaToRomaji(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const next = s[i + 1];
    if (c === "っ") {
      // 次の音の子音を重ねる
      const r = next ? (KANA[next] ?? "") : "";
      out += r[0] && !"aiueo".includes(r[0]) ? r[0] : "";
      continue;
    }
    if (c === "ー") continue;
    const r = KANA[c];
    if (r == null) {
      out += c;
      continue;
    }
    if (next && SMALL_Y[next] && r.endsWith("i") && r.length > 1) {
      // きゃ → kya、しゃ → sya、じゃ → zya
      out += r.slice(0, -1) + "y" + SMALL_Y[next];
      i++;
      continue;
    }
    out += r;
  }
  return out;
}

/** ヘボン式などの書き方を訓令式寄りにそろえ、伸ばす音を 1文字にする */
function canon(romaji: string): string {
  return romaji
    .replace(/sh(?=[aiueo])/g, "sy")
    .replace(/ch(?=[aiueo])/g, "ty")
    .replace(/tsu/g, "tu")
    .replace(/fu/g, "hu")
    .replace(/j(?=[aueo])/g, "zy")
    .replace(/ji/g, "zi")
    .replace(/m(?=[bp])/g, "n") // shimbashi → sinbasi
    .replace(/syi/g, "si")
    .replace(/tyi/g, "ti")
    .replace(/zyi/g, "zi")
    .replace(/oh(?![aiueoy])/g, "o") // ohsaka
    .replace(/ou/g, "o")
    .replace(/([aiueo])\1+/g, "$1"); // oo → o、uu → u
}

/** 検索で比べる形: 入力（ローマ字・かな）と読みの両方をこれに通す */
export function searchKey(s: string): string {
  const h = toHiragana(s.trim().toLowerCase()).replace(/[\s\-'・]/g, "");
  return canon(hiraganaToRomaji(h));
}

/** 入力がローマ字かかなの「読み」として比べられるか（漢字を含むなら名前で比べる） */
export function isReading(s: string): boolean {
  return /^[a-zA-Zａ-ｚＡ-Ｚぁ-んァ-ヶｦ-ﾟー\s\-']+$/.test(s.trim());
}
