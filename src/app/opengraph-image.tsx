import { ImageResponse } from "next/og";
import { loadSeoConfig } from "@/server/seo-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "Sumi Chat — AI Voice & Text Chatbot";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  const seo = loadSeoConfig();
  const headline = (seo.ogTitle || seo.title).slice(0, 88);
  const subtext = (seo.ogDescription || seo.description).slice(0, 175);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background:
            "linear-gradient(135deg, #fef3c7 0%, #fffbeb 48%, #e0f2fe 100%)",
          fontFamily: "sans-serif",
        }}
      >
        {/* Brand Row */}
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div
            style={{
              width: 84,
              height: 84,
              borderRadius: 24,
              background: "#fbbf24",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 12px 30px rgba(245, 158, 11, 0.28)",
            }}
          >
            <svg width="64" height="64" viewBox="0 0 64 64">
              <circle cx="32" cy="34" r="22" fill="#fde047" stroke="#ca8a04" strokeWidth="2.5" />
              <circle cx="24" cy="30" r="3.5" fill="#1e293b" />
              <circle cx="40" cy="30" r="3.5" fill="#1e293b" />
              <path
                d="M25 40Q32 46 39 40"
                fill="none"
                stroke="#1e293b"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 32, fontWeight: 800, color: "#0f172a" }}>
              {seo.siteName}
            </span>
            <span style={{ fontSize: 18, color: "#b45309", fontWeight: 600 }}>
              {seo.siteUrl.replace(/^https?:\/\//, "")}
            </span>
          </div>
        </div>

        {/* Center Title & Description */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div
            style={{
              fontSize: 52,
              fontWeight: 800,
              color: "#0f172a",
              lineHeight: 1.15,
              letterSpacing: "-0.02em",
            }}
          >
            {headline}
          </div>
          <div
            style={{
              fontSize: 24,
              color: "#334155",
              lineHeight: 1.45,
              maxWidth: 980,
            }}
          >
            {subtext}
          </div>
        </div>

        {/* Feature Badges */}
        <div style={{ display: "flex", gap: 14 }}>
          {["Tiếng Việt & English", "Voice Chat Realtime", "Music Player", "Miễn phí 100%"].map(
            (badge) => (
              <div
                key={badge}
                style={{
                  padding: "10px 22px",
                  borderRadius: 999,
                  background: "#ffffff",
                  border: "2px solid #fcd34d",
                  fontSize: 20,
                  fontWeight: 700,
                  color: "#78350f",
                }}
              >
                {badge}
              </div>
            )
          )}
        </div>
      </div>
    ),
    size
  );
}
