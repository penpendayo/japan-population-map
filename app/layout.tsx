import type { Metadata } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "全国 町丁・字別 人口増減マップ（国勢調査 2010〜2025）",
  description:
    "国勢調査の小地域集計（2010・2015・2020・2025年）から、全国の町丁・字ごとの人口と増減率を地図の濃淡で表示します。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
