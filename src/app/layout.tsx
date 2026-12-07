import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "XiaoZhi Chat — Trò chuyện AI Tiếng Việt & English",
  description:
    "Trò chuyện trực tiếp bằng văn bản và giọng nói với XiaoZhi AI (hỗ trợ Tiếng Việt và English).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen font-sans text-slate-900 antialiased selection:bg-amber-300/60 selection:text-slate-950">
        {children}
      </body>
    </html>
  );
}
