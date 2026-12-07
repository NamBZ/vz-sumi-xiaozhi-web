import { ChevronDown, Globe2, Mic, Music, Sparkles } from "lucide-react";
import type { SeoConfig } from "@/server/seo-store";

interface SeoSectionProps {
  seo: SeoConfig;
}

const HIGHLIGHTS = [
  {
    icon: Mic,
    title: "Trò chuyện giọng nói tự nhiên",
    desc: "Nói chuyện trực tiếp bằng micro với phản hồi giọng nói thời gian thực, tự động nhận diện khi bạn ngừng nói.",
  },
  {
    icon: Globe2,
    title: "Song ngữ Tiếng Việt & English",
    desc: "Chuyển đổi mượt mà giữa hai trợ lý riêng biệt cho Tiếng Việt và English chỉ với một chạm.",
  },
  {
    icon: Music,
    title: "Tìm & phát nhạc ngay trong khung chat",
    desc: "Ra lệnh bằng giọng nói hoặc tìm kiếm trực tiếp tên bài hát, ca sĩ yêu thích để thưởng thức tức thì.",
  },
];

/**
 * Below-the-fold semantic SEO introduction & FAQ block (inspired by sim.vuiz.net).
 * Keeps the chat viewport clean above the fold while supplying rich indexable copy.
 */
export function SeoSection({ seo }: SeoSectionProps) {
  if (!seo.showSeoSection) return null;

  return (
    <section
      aria-label="Giới thiệu và câu hỏi thường gặp"
      className="border-t border-amber-200/70 bg-white px-4 py-12 text-slate-700"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-10">
        {/* Intro */}
        <article className="space-y-3 text-center">
          <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
            <Sparkles className="h-3.5 w-3.5 text-amber-600" />
            {seo.siteName}
          </div>
          <h2 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
            {seo.introHeading}
          </h2>
          <p className="mx-auto max-w-2xl text-sm leading-relaxed text-slate-600">
            {seo.introText}
          </p>
        </article>

        {/* Highlights */}
        <div className="grid gap-4 sm:grid-cols-3">
          {HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4"
              >
                <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/25 text-amber-800">
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.desc}</p>
              </div>
            );
          })}
        </div>

        {/* FAQ */}
        {seo.faqs.length > 0 ? (
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Câu hỏi thường gặp</h2>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-slate-50/50">
              {seo.faqs.map((faq) => (
                <details key={faq.question} className="group px-4 py-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-slate-900">
                    <span>{faq.question}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">{faq.answer}</p>
                </details>
              ))}
            </div>
          </div>
        ) : null}

        {/* Keywords Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-5 text-[11px] text-slate-400">
          <span>© {new Date().getFullYear()} {seo.siteName}</span>
          <div className="flex flex-wrap gap-1.5">
            {seo.keywords.slice(0, 6).map((kw) => (
              <span
                key={kw}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] text-slate-500"
              >
                {kw}
              </span>
            ))}
          </div>
        </footer>
      </div>
    </section>
  );
}
