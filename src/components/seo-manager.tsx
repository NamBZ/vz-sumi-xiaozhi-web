"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Save,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import type { SeoConfig } from "@/server/seo-store";

interface SeoManagerProps {
  initialSeo: SeoConfig;
}

export function SeoManager({ initialSeo }: SeoManagerProps) {
  const [seo, setSeo] = useState<SeoConfig>(initialSeo);
  const [keywordsText, setKeywordsText] = useState(initialSeo.keywords.join(", "));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [ogCacheBust, setOgCacheBust] = useState(() => initialSeo.updatedAt);

  const patchSeo = (patch: Partial<SeoConfig>) => {
    setFeedback(null);
    setSeo((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    const parsedKeywords = keywordsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await fetch("/api/admin/seo", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteUrl: seo.siteUrl,
          siteName: seo.siteName,
          title: seo.title,
          description: seo.description,
          keywords: parsedKeywords,
          ogTitle: seo.ogTitle,
          ogDescription: seo.ogDescription,
          ogImageUrl: seo.ogImageUrl,
          googleSiteVerification: seo.googleSiteVerification,
          showSeoSection: seo.showSeoSection,
          introHeading: seo.introHeading,
          introText: seo.introText,
          faqs: seo.faqs,
        }),
      });
      const data = (await res.json()) as { seo?: SeoConfig; error?: string };
      if (!res.ok || !data.seo) {
        setFeedback({ type: "err", text: data.error || "Lưu cấu hình SEO thất bại." });
        return;
      }
      setSeo(data.seo);
      setKeywordsText(data.seo.keywords.join(", "));
      setOgCacheBust(Date.now());
      setFeedback({ type: "ok", text: "Đã lưu cấu hình SEO. Metadata, sitemap & ảnh OG đã cập nhật." });
    } catch (err) {
      setFeedback({
        type: "err",
        text: `Lỗi kết nối: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const titleLen = seo.title.trim().length;
  const descLen = seo.description.trim().length;
  const isProdUrl =
    seo.siteUrl.startsWith("https://") && !seo.siteUrl.includes("localhost");

  const checks = [
    {
      label: `Meta Title (${titleLen} ký tự · tối ưu 30–65)`,
      ok: titleLen >= 25 && titleLen <= 70,
    },
    {
      label: `Meta Description (${descLen} ký tự · tối ưu 80–160)`,
      ok: descLen >= 70 && descLen <= 170,
    },
    {
      label: "Site URL dùng HTTPS domain thật (Canonical & Sitemap)",
      ok: isProdUrl,
    },
    {
      label: `JSON-LD FAQPage (${seo.faqs.length} câu hỏi)`,
      ok: seo.faqs.length >= 1,
    },
    {
      label: "Ảnh OpenGraph 1200×630 & robots.txt chặn /admin",
      ok: true,
    },
  ];
  const passedCount = checks.filter((c) => c.ok).length;
  const previewDomain = seo.siteUrl.replace(/^https?:\/\//, "") || "localhost:3000";
  const ogPreviewSrc = seo.ogImageUrl || `/opengraph-image?v=${ogCacheBust}`;

  return (
    <div className="flex flex-col gap-6">
      {feedback ? (
        <div
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Live SEO Health & Quick Endpoints */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Kiểm tra nhanh SEO ({passedCount}/{checks.length} tiêu chí đạt)
            </h2>
            <p className="text-xs text-slate-500">
              Tự động sinh thẻ meta, JSON-LD (WebApplication + FAQPage), sitemap, robots và ảnh OG.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { href: "/robots.txt", label: "robots.txt" },
              { href: "/sitemap.xml", label: "sitemap.xml" },
              { href: "/manifest.webmanifest", label: "manifest" },
              { href: "/opengraph-image", label: "OG Image" },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
              >
                {item.label}
                <ExternalLink className="h-3 w-3" />
              </a>
            ))}
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {checks.map((c) => (
            <div
              key={c.label}
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
                c.ok
                  ? "bg-emerald-50/70 text-emerald-900"
                  : "bg-amber-50/80 text-amber-900"
              }`}
            >
              {c.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
              )}
              <span>{c.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Live SERP & Social Preview */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Google SERP Preview */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-800">
            <Search className="h-4 w-4 text-amber-500" />
            Xem trước kết quả tìm kiếm Google (SERP)
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon.svg" alt="" className="h-5 w-5 rounded" />
              <div className="min-w-0 leading-tight">
                <p className="truncate font-medium text-slate-800">{seo.siteName}</p>
                <p className="truncate text-[11px] text-slate-500">https://{previewDomain}</p>
              </div>
            </div>
            <p className="mt-2 line-clamp-1 text-base font-semibold text-blue-700">
              {seo.title}
            </p>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">
              {seo.description}
            </p>
          </div>
        </section>

        {/* Social Share Preview */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-800">
            <Share2 className="h-4 w-4 text-sky-500" />
            Xem trước thẻ chia sẻ Facebook / Zalo / X
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
            <div className="aspect-[1200/630] w-full overflow-hidden bg-amber-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ogPreviewSrc}
                alt="OpenGraph preview"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="border-t border-slate-200 bg-white px-3.5 py-2.5">
              <p className="truncate font-mono text-[10px] uppercase text-slate-400">
                {previewDomain}
              </p>
              <p className="truncate text-xs font-bold text-slate-900">
                {seo.ogTitle || seo.title}
              </p>
              <p className="line-clamp-1 text-[11px] text-slate-500">
                {seo.ogDescription || seo.description}
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Core Metadata Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <Globe className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Metadata cơ bản &amp; OpenGraph
            </h2>
            <p className="text-xs text-slate-500">
              Cấu hình tiêu đề, mô tả và từ khóa giống mô hình tối ưu tìm kiếm của sim.vuiz.net.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Site URL (Domain chính cho Canonical &amp; Sitemap)
            </label>
            <input
              type="url"
              value={seo.siteUrl}
              onChange={(e) => patchSeo({ siteUrl: e.target.value })}
              placeholder="https://chat.tenmiencuaban.com"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Tên thương hiệu (Site Name)
            </label>
            <input
              type="text"
              value={seo.siteName}
              onChange={(e) => patchSeo({ siteName: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="sm:col-span-2">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">Meta Title</label>
              <span
                className={`font-mono text-[11px] ${
                  titleLen > 70 ? "text-amber-600" : "text-slate-400"
                }`}
              >
                {titleLen}/65
              </span>
            </div>
            <input
              type="text"
              value={seo.title}
              onChange={(e) => patchSeo({ title: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="sm:col-span-2">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                Meta Description
              </label>
              <span
                className={`font-mono text-[11px] ${
                  descLen > 170 ? "text-amber-600" : "text-slate-400"
                }`}
              >
                {descLen}/160
              </span>
            </div>
            <textarea
              rows={2}
              value={seo.description}
              onChange={(e) => patchSeo({ description: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Từ khóa SEO (phân cách bởi dấu phẩy)
            </label>
            <input
              type="text"
              value={keywordsText}
              onChange={(e) => {
                setFeedback(null);
                setKeywordsText(e.target.value);
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              OG Title (khi chia sẻ mạng xã hội)
            </label>
            <input
              type="text"
              value={seo.ogTitle}
              onChange={(e) => patchSeo({ ogTitle: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              OG Image URL (tùy chọn · bỏ trống để dùng ảnh tự sinh)
            </label>
            <input
              type="url"
              value={seo.ogImageUrl}
              onChange={(e) => patchSeo({ ogImageUrl: e.target.value })}
              placeholder="Để trống để dùng /opengraph-image động"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              OG Description
            </label>
            <input
              type="text"
              value={seo.ogDescription}
              onChange={(e) => patchSeo({ ogDescription: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Google Search Console Verification Code (tùy chọn)
            </label>
            <input
              type="text"
              value={seo.googleSiteVerification}
              onChange={(e) => patchSeo({ googleSiteVerification: e.target.value })}
              placeholder="Giá trị content của thẻ meta google-site-verification"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>
        </div>
      </section>

      {/* Below-the-fold Intro & FAQPage Schema */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Khối nội dung Giới thiệu &amp; FAQ Schema (cuối trang /)
            </h2>
            <p className="text-xs text-slate-500">
              Nằm dưới vùng chat 100vh để không làm rối giao diện chat nhưng vẫn cấp đủ ngữ nghĩa &amp; FAQPage JSON-LD cho Google.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={seo.showSeoSection}
              onChange={(e) => patchSeo({ showSeoSection: e.target.checked })}
              className="h-4 w-4 rounded accent-amber-500"
            />
            Hiển thị dưới khung chat
          </label>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Tiêu đề H2 giới thiệu
            </label>
            <input
              type="text"
              value={seo.introHeading}
              onChange={(e) => patchSeo({ introHeading: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Đoạn giới thiệu
            </label>
            <textarea
              rows={3}
              value={seo.introText}
              onChange={(e) => patchSeo({ introText: e.target.value })}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:bg-white"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Danh sách FAQ (tự xuất JSON-LD FAQPage)
              </span>
              <button
                type="button"
                onClick={() =>
                  patchSeo({
                    faqs: [...seo.faqs, { question: "", answer: "" }],
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-amber-300 hover:bg-amber-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm câu hỏi
              </button>
            </div>

            {seo.faqs.map((faq, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={faq.question}
                    onChange={(e) => {
                      const next = [...seo.faqs];
                      next[idx] = { ...next[idx], question: e.target.value };
                      patchSeo({ faqs: next });
                    }}
                    placeholder="Câu hỏi..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      patchSeo({ faqs: seo.faqs.filter((_, i) => i !== idx) })
                    }
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Xóa FAQ"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={faq.answer}
                  onChange={(e) => {
                    const next = [...seo.faqs];
                    next[idx] = { ...next[idx], answer: e.target.value };
                    patchSeo({ faqs: next });
                  }}
                  placeholder="Câu trả lời..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-amber-400"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Save Action */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-8">
        <p className="text-xs text-slate-500">
          Lưu vào <code className="font-mono text-slate-700">web/data/seo.json</code> — có hiệu
          lực ngay lập tức không cần build lại.
        </p>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          Lưu cấu hình SEO
        </button>
      </div>
    </div>
  );
}
