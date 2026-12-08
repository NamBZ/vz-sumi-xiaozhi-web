import fs from "node:fs";
import path from "node:path";
import { getDataDir, getSettingJson, setSettingJson } from "./db";

export interface SeoFaqItem {
  question: string;
  answer: string;
}

export interface SeoConfig {
  siteUrl: string;
  siteName: string;
  title: string;
  description: string;
  keywords: string[];
  ogTitle: string;
  ogDescription: string;
  ogImageUrl: string;
  googleSiteVerification: string;
  showSeoSection: boolean;
  introHeading: string;
  introText: string;
  faqs: SeoFaqItem[];
  updatedAt: number;
}

function getLegacySeoFile(): string {
  return path.join(getDataDir(), "seo.json");
}

export function createDefaultSeoConfig(): SeoConfig {
  const envUrl = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
  return {
    siteUrl: envUrl,
    siteName: "Sumi Chat",
    title: "Chat Sumi Online — Trợ lý AI Giọng Nói & Chat Tiếng Việt, English",
    description:
      "Trò chuyện miễn phí với Sumi AI online — chatbot thông minh hỗ trợ nói chuyện bằng giọng nói, chat vui Tiếng Việt & English, nghe nhạc trực tuyến ngay trên trình duyệt.",
    keywords: [
      "chat sumi",
      "sumi online",
      "simsumi",
      "chatbot ai tiếng việt",
      "chat với ai miễn phí",
      "chat vui online",
      "trợ lý ảo giọng nói",
      "ai voice chat vietnamese english",
    ],
    ogTitle: "Chat Sumi Online — Trợ lý AI Giọng Nói & Chat Vui Miễn Phí",
    ogDescription:
      "Nhắn tin, nói chuyện trực tiếp bằng micro và nghe nhạc cùng trợ lý AI Sumi hỗ trợ Tiếng Việt & English ngay trên web.",
    ogImageUrl: "",
    googleSiteVerification: "",
    showSeoSection: true,
    introHeading: "Chat Sumi Online — Trợ lý AI Trò Chuyện Giọng Nói & Văn Bản",
    introText:
      "Sumi mang trải nghiệm trò chuyện tự nhiên với trợ lý AI lên trình duyệt, không cần cài đặt. Bạn có thể chuyển đổi nhanh giữa bot Tiếng Việt và English, nói chuyện trực tiếp bằng micro với phản hồi giọng nói tức thì, hoặc yêu cầu Sumi tìm và phát nhạc yêu thích.",
    faqs: [
      {
        question: "Chat Sumi Online có miễn phí không?",
        answer:
          "Hoàn toàn miễn phí trên trình duyệt. Bạn chỉ cần mở trang web, chọn ngôn ngữ Tiếng Việt hoặc English và bắt đầu trò chuyện bằng văn bản hoặc giọng nói.",
      },
      {
        question: "Làm sao để nói chuyện bằng giọng nói với Sumi?",
        answer:
          "Nhấn vào biểu tượng micro bên cạnh ô nhập chữ và cho phép trình duyệt truy cập micro. Khi bạn nói xong, hệ thống sẽ tự động nhận diện và trả lời bằng cả chữ lẫn giọng nói.",
      },
      {
        question: "Tôi có thể yêu cầu Sumi mở nhạc được không?",
        answer:
          "Có. Bạn có thể nói trực tiếp với bot (ví dụ: 'Mở bài Nơi này có anh') hoặc nhấn biểu tượng nốt nhạc ở góc trên để tìm và phát bài hát yêu thích.",
      },
    ],
    updatedAt: Date.now(),
  };
}

function cleanUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return u.toString().replace(/\/+$/, "");
    }
  } catch {
    // Fall back
  }
  return fallback;
}

function cleanImageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed.slice(0, 300);
  }
  return cleanUrl(trimmed, "");
}

function normalizeSeo(raw: unknown): SeoConfig {
  const base = createDefaultSeoConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<SeoConfig>;
  const str = (v: unknown, fb: string, max = 500) =>
    typeof v === "string" ? v.trim().slice(0, max) : fb;

  const keywords = Array.isArray(r.keywords)
    ? r.keywords
        .map((k) => (typeof k === "string" ? k.trim() : ""))
        .filter(Boolean)
        .slice(0, 30)
    : base.keywords;

  const faqs = Array.isArray(r.faqs)
    ? r.faqs
        .filter(
          (item): item is SeoFaqItem =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as SeoFaqItem).question === "string" &&
            typeof (item as SeoFaqItem).answer === "string"
        )
        .map((item) => ({
          question: item.question.trim().slice(0, 200),
          answer: item.answer.trim().slice(0, 600),
        }))
        .filter((item) => item.question && item.answer)
        .slice(0, 10)
    : base.faqs;

  const siteUrl = cleanUrl(r.siteUrl, base.siteUrl) || base.siteUrl;
  const ogImageUrl = cleanImageUrl(r.ogImageUrl);

  return {
    siteUrl,
    siteName: str(r.siteName, base.siteName, 80) || base.siteName,
    title: str(r.title, base.title, 120) || base.title,
    description: str(r.description, base.description, 320) || base.description,
    keywords: keywords.length > 0 ? keywords : base.keywords,
    ogTitle: str(r.ogTitle, base.ogTitle, 120),
    ogDescription: str(r.ogDescription, base.ogDescription, 320),
    ogImageUrl,
    googleSiteVerification: str(r.googleSiteVerification, "", 120),
    showSeoSection:
      typeof r.showSeoSection === "boolean" ? r.showSeoSection : base.showSeoSection,
    introHeading: str(r.introHeading, base.introHeading, 160),
    introText: str(r.introText, base.introText, 1200),
    faqs,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : base.updatedAt,
  };
}

export function loadSeoConfig(): SeoConfig {
  const stored = getSettingJson<SeoConfig>("seo");
  if (stored) {
    return normalizeSeo(stored);
  }

  // One-time migration from legacy data/seo.json if present
  try {
    const legacy = JSON.parse(fs.readFileSync(getLegacySeoFile(), "utf8")) as unknown;
    const normalized = normalizeSeo(legacy);
    setSettingJson("seo", normalized);
    return normalized;
  } catch {
    const fresh = createDefaultSeoConfig();
    setSettingJson("seo", fresh);
    return fresh;
  }
}

export function saveSeoConfig(patch: Partial<Omit<SeoConfig, "updatedAt">>): SeoConfig {
  const current = loadSeoConfig();
  const next = normalizeSeo({
    ...current,
    ...patch,
    updatedAt: Date.now(),
  });
  setSettingJson("seo", next);
  return next;
}
