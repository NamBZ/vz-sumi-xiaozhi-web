import type { BotId, ChatMessage } from "./xiaozhi-types";

export interface ShareCardOptions {
  botId: BotId;
  botName: string;
  siteName: string;
  siteUrl: string;
  messages: ChatMessage[];
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | { tl: number; tr: number; br: number; bl: number }
): void {
  const rad =
    typeof r === "number" ? { tl: r, tr: r, br: r, bl: r } : r;
  ctx.beginPath();
  ctx.moveTo(x + rad.tl, y);
  ctx.lineTo(x + w - rad.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad.tr);
  ctx.lineTo(x + w, y + h - rad.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad.br, y + h);
  ctx.lineTo(x + rad.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad.bl);
  ctx.lineTo(x, y + rad.tl);
  ctx.quadraticCurveTo(x, y, x + rad.tl, y);
  ctx.closePath();
}

function drawChickAvatar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
): void {
  ctx.save();
  // White circular badge
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = Math.max(2, radius * 0.09);
  ctx.strokeStyle = "#fde68a";
  ctx.stroke();

  // Chick head
  const headR = radius * 0.72;
  ctx.beginPath();
  ctx.arc(cx, cy + radius * 0.06, headR, 0, Math.PI * 2);
  ctx.fillStyle = "#fde047";
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, radius * 0.06);
  ctx.strokeStyle = "#eab308";
  ctx.stroke();

  // Cute top tuft
  ctx.beginPath();
  ctx.arc(cx - headR * 0.08, cy - headR * 0.88, headR * 0.18, 0, Math.PI * 2);
  ctx.arc(cx + headR * 0.14, cy - headR * 0.82, headR * 0.15, 0, Math.PI * 2);
  ctx.fillStyle = "#facc15";
  ctx.fill();

  // Rosy cheeks
  ctx.fillStyle = "rgba(253, 164, 175, 0.7)";
  ctx.beginPath();
  ctx.ellipse(
    cx - headR * 0.52,
    cy + headR * 0.18,
    headR * 0.17,
    headR * 0.11,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(
    cx + headR * 0.52,
    cy + headR * 0.18,
    headR * 0.17,
    headR * 0.11,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Happy eyes
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = Math.max(2, radius * 0.1);
  ctx.lineCap = "round";

  ctx.beginPath();
  ctx.arc(cx - headR * 0.3, cy - headR * 0.02, headR * 0.14, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx + headR * 0.3, cy - headR * 0.02, headR * 0.14, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();

  // Smile
  ctx.beginPath();
  ctx.arc(cx, cy + headR * 0.14, headR * 0.24, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();

  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        // Handle single very long word without spaces
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = "";
          for (const ch of Array.from(word)) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          line = chunk;
        } else {
          line = word;
        }
      }
    }
    if (line) out.push(line);
  }
  return out.length > 0 ? out : [""];
}

function cleanDomain(siteUrl: string): string {
  try {
    const u = new URL(siteUrl);
    return u.host.replace(/^www\./i, "");
  } catch {
    return siteUrl.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || "sim.vuiz.net";
  }
}

/**
 * Renders a crisp high-DPI SimSimi-style Share Card PNG on an offscreen HTML5 Canvas.
 */
export async function renderChatShareCard(options: ShareCardOptions): Promise<Blob> {
  const WIDTH = 960;
  const OUTER_PAD = 40;
  const CARD_X = OUTER_PAD;
  const CARD_Y = OUTER_PAD;
  const CARD_W = WIDTH - OUTER_PAD * 2;
  const HEADER_H = 112;
  const FOOTER_H = 84;
  const BODY_PAD_X = 36;
  const BODY_PAD_Y = 34;
  const BUBBLE_GAP = 22;
  const LINE_HEIGHT = 36;
  const BUBBLE_PAD_X = 24;
  const BUBBLE_PAD_Y = 18;
  const MAX_BUBBLE_W = 590;
  const FONT_STACK = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) {
    throw new Error("Canvas 2D không khả dụng trên trình duyệt này.");
  }

  mctx.font = `500 26px ${FONT_STACK}`;

  interface LayoutItem {
    msg: ChatMessage;
    lines: string[];
    bubbleW: number;
    bubbleH: number;
  }

  const items: LayoutItem[] = options.messages.map((msg) => {
    const text =
      msg.source === "music" && msg.track
        ? `🎵 ${msg.track.title} — ${msg.track.artist}`
        : msg.content;
    const lines = wrapTextLines(mctx, text, MAX_BUBBLE_W - BUBBLE_PAD_X * 2);
    let maxLineW = 0;
    for (const line of lines) {
      const w = mctx.measureText(line).width;
      if (w > maxLineW) maxLineW = w;
    }
    const bubbleW = Math.min(
      MAX_BUBBLE_W,
      Math.max(120, Math.ceil(maxLineW) + BUBBLE_PAD_X * 2)
    );
    const bubbleH = lines.length * LINE_HEIGHT + BUBBLE_PAD_Y * 2;
    return { msg, lines, bubbleW, bubbleH };
  });

  const bodyContentH =
    items.reduce((sum, it) => sum + it.bubbleH, 0) +
    Math.max(0, items.length - 1) * BUBBLE_GAP;
  const BODY_H = Math.max(200, bodyContentH + BODY_PAD_Y * 2);
  const CARD_H = HEADER_H + BODY_H + FOOTER_H;
  const HEIGHT = CARD_H + OUTER_PAD * 2;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D không khả dụng.");
  }

  // Warm outer gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  bgGrad.addColorStop(0, "#fef3c7");
  bgGrad.addColorStop(0.5, "#fffbeb");
  bgGrad.addColorStop(1, "#fde68a");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Decorative soft circles
  ctx.fillStyle = "rgba(251, 191, 36, 0.18)";
  ctx.beginPath();
  ctx.arc(WIDTH - 60, 70, 120, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(80, HEIGHT - 70, 110, 0, Math.PI * 2);
  ctx.fill();

  // Main Card Container with shadow
  ctx.save();
  ctx.shadowColor = "rgba(120, 53, 15, 0.14)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, CARD_X, CARD_Y, CARD_W, CARD_H, 34);
  ctx.fillStyle = "#fffdf7";
  ctx.fill();
  ctx.restore();

  // Clip inside card
  ctx.save();
  roundRectPath(ctx, CARD_X, CARD_Y, CARD_W, CARD_H, 34);
  ctx.clip();

  // Header Gradient
  const headerGrad = ctx.createLinearGradient(CARD_X, CARD_Y, CARD_X + CARD_W, CARD_Y);
  headerGrad.addColorStop(0, "#fbbf24");
  headerGrad.addColorStop(0.5, "#facc15");
  headerGrad.addColorStop(1, "#fcd34d");
  ctx.fillStyle = headerGrad;
  ctx.fillRect(CARD_X, CARD_Y, CARD_W, HEADER_H);

  // Header Mascot
  drawChickAvatar(ctx, CARD_X + 64, CARD_Y + HEADER_H / 2, 34);

  // Bot Title & Subtitle
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 30px ${FONT_STACK}`;
  ctx.textBaseline = "middle";
  ctx.fillText(options.botName || "Sumi", CARD_X + 114, CARD_Y + HEADER_H / 2 - 14);

  ctx.fillStyle = "rgba(69, 26, 3, 0.78)";
  ctx.font = `600 20px ${FONT_STACK}`;
  const sub = options.botId === "en" ? "AI Voice & Chat Companion" : "Trợ lý AI Trò Chuyện & Giọng Nói";
  ctx.fillText(sub, CARD_X + 114, CARD_Y + HEADER_H / 2 + 18);

  // Language Badge on right of header
  const badgeText = options.botId === "en" ? "EN" : "VI";
  const badgeW = 74;
  const badgeH = 38;
  const badgeX = CARD_X + CARD_W - badgeW - 32;
  const badgeY = CARD_Y + (HEADER_H - badgeH) / 2;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 19);
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 20px ${FONT_STACK}`;
  ctx.textAlign = "center";
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);
  ctx.textAlign = "left";

  // Chat Messages
  let curY = CARD_Y + HEADER_H + BODY_PAD_Y;
  ctx.textBaseline = "top";

  for (const item of items) {
    const isUser = item.msg.role === "user";
    if (isUser) {
      const bx = CARD_X + CARD_W - BODY_PAD_X - item.bubbleW;
      roundRectPath(ctx, bx, curY, item.bubbleW, item.bubbleH, {
        tl: 24,
        tr: 6,
        br: 24,
        bl: 24,
      });
      ctx.fillStyle = "#0ea5e9";
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = `500 26px ${FONT_STACK}`;
      item.lines.forEach((line, i) => {
        ctx.fillText(line, bx + BUBBLE_PAD_X, curY + BUBBLE_PAD_Y + i * LINE_HEIGHT + 3);
      });
    } else {
      const avatarR = 24;
      const avatarX = CARD_X + BODY_PAD_X + avatarR;
      const avatarY = curY + item.bubbleH - avatarR;
      drawChickAvatar(ctx, avatarX, avatarY, avatarR);

      const bx = CARD_X + BODY_PAD_X + avatarR * 2 + 16;
      roundRectPath(ctx, bx, curY, item.bubbleW, item.bubbleH, {
        tl: 6,
        tr: 24,
        br: 24,
        bl: 24,
      });
      ctx.fillStyle = "#fef3c7";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(253, 230, 138, 0.95)";
      ctx.stroke();

      ctx.fillStyle = "#0f172a";
      ctx.font = `500 26px ${FONT_STACK}`;
      item.lines.forEach((line, i) => {
        ctx.fillText(line, bx + BUBBLE_PAD_X, curY + BUBBLE_PAD_Y + i * LINE_HEIGHT + 3);
      });
    }

    curY += item.bubbleH + BUBBLE_GAP;
  }

  // Footer Watermark Strip
  const footerY = CARD_Y + HEADER_H + BODY_H;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(CARD_X, footerY, CARD_W, FOOTER_H);
  ctx.strokeStyle = "rgba(253, 230, 138, 0.8)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(CARD_X, footerY);
  ctx.lineTo(CARD_X + CARD_W, footerY);
  ctx.stroke();

  const domain = cleanDomain(options.siteUrl);
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#64748b";
  ctx.font = `600 21px ${FONT_STACK}`;
  const cta =
    options.botId === "en" ? "Chat with AI for free at" : "Chat AI miễn phí tại";
  ctx.fillText(cta, CARD_X + 36, footerY + FOOTER_H / 2);

  // Domain pill
  ctx.font = `800 22px ${FONT_STACK}`;
  const domainW = Math.ceil(ctx.measureText(domain).width) + 36;
  const pillX = CARD_X + CARD_W - domainW - 36;
  const pillY = footerY + (FOOTER_H - 44) / 2;
  roundRectPath(ctx, pillX, pillY, domainW, 44, 22);
  ctx.fillStyle = "#fef3c7";
  ctx.fill();
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#78350f";
  ctx.textAlign = "center";
  ctx.fillText(domain, pillX + domainW / 2, pillY + 22);
  ctx.textAlign = "left";

  ctx.restore();

  // Outer card border
  roundRectPath(ctx, CARD_X, CARD_Y, CARD_W, CARD_H, 34);
  ctx.strokeStyle = "rgba(251, 191, 36, 0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Không thể xuất ảnh PNG."));
      },
      "image/png",
      0.95
    );
  });
}
