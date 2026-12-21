import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Audio Pipelines by Saul Kim",
  description: "브라우저 스트리밍 전사(무압축 전문) · 자동 분류 · GDrive 등급별 적재 · Notion 아카이브.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="antialiased min-h-screen bg-white text-[#1d1d1f] dark:bg-[#161618] dark:text-[#f5f5f7] transition-colors">
        {children}
      </body>
    </html>
  );
}
