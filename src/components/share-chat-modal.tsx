"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, Loader2, Share2, X } from "lucide-react";
import { renderChatShareCard } from "@/lib/share-card-renderer";
import type { BotId, ChatMessage } from "@/lib/xiaozhi-types";

interface ShareChatModalProps {
  botId: BotId;
  botName: string;
  siteName: string;
  siteUrl: string;
  messages: ChatMessage[];
  onClose: () => void;
}

export function ShareChatModal({
  botId,
  botName,
  siteName,
  siteUrl,
  messages,
  onClose,
}: ShareChatModalProps) {
  const isEn = botId === "en";
  const shareableMessages = useMemo(
    () => messages.filter((m) => m.role !== "system" && !m.streaming).slice(-12),
    [messages]
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(shareableMessages.slice(-6).map((m) => m.id))
  );
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [rendering, setRendering] = useState(true);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const chosenMessages = useMemo(
    () => shareableMessages.filter((m) => selectedIds.has(m.id)),
    [shareableMessages, selectedIds]
  );

  useEffect(() => {
    let cancelled = false;
    let nextUrl: string | null = null;

    if (chosenMessages.length === 0) {
      setPreviewUrl(null);
      setBlob(null);
      setRendering(false);
      return;
    }

    setRendering(true);
    setStatusMsg(null);
    void renderChatShareCard({
      botId,
      botName,
      siteName,
      siteUrl,
      messages: chosenMessages,
    })
      .then((rendered) => {
        if (cancelled) return;
        nextUrl = URL.createObjectURL(rendered);
        setBlob(rendered);
        setPreviewUrl(nextUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setStatusMsg(isEn ? "Could not generate image." : "Không thể tạo ảnh chia sẻ.");
        }
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [botId, botName, siteName, siteUrl, chosenMessages, isEn]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleDownload = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sumi-chat-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyImage = async () => {
    if (!blob || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      setStatusMsg(
        isEn
          ? "Browser doesn't support copying images — use Download instead."
          : "Trình duyệt chưa hỗ trợ sao chép ảnh — hãy dùng nút Tải ảnh."
      );
      return;
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMsg(
        isEn ? "Could not copy image to clipboard." : "Không thể sao chép ảnh vào bộ nhớ tạm."
      );
    }
  };

  const handleNativeShare = async () => {
    if (!blob) return;
    const file = new File([blob], "sumi-chat.png", { type: "image/png" });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
    };
    if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: siteName,
          text: isEn ? `Chatting with ${botName} at ${siteUrl}` : `Đoạn chat vui cùng ${botName} tại ${siteUrl}`,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    handleDownload();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-3 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? "Share chat card" : "Chụp & chia sẻ đoạn chat"}
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-amber-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
              <Share2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isEn ? "Share Chat Card" : "Chụp & Chia sẻ đoạn chat"}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isEn
                  ? "Pick messages to include in your shareable image"
                  : "Chọn tin nhắn muốn hiện trên ảnh để tải hoặc chia sẻ"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {/* Preview Image */}
          <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-2xl border border-amber-200/80 bg-amber-50/40 p-2">
            {rendering ? (
              <div className="flex items-center gap-2 py-10 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                <span>{isEn ? "Generating card..." : "Đang tạo ảnh..."}</span>
              </div>
            ) : previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt="Chat share card preview"
                className="max-h-72 w-auto rounded-xl object-contain shadow-sm"
              />
            ) : (
              <p className="py-8 text-xs text-slate-400">
                {isEn ? "Select at least 1 message" : "Chọn ít nhất 1 tin nhắn"}
              </p>
            )}
          </div>

          {statusMsg ? (
            <p className="text-center text-xs font-medium text-rose-600">{statusMsg}</p>
          ) : null}

          {/* Message Picker */}
          <div>
            <p className="mb-1.5 text-[11px] font-semibold text-slate-600">
              {isEn
                ? `Messages (${chosenMessages.length}/${shareableMessages.length})`
                : `Chọn tin nhắn hiển thị (${chosenMessages.length}/${shareableMessages.length})`}
            </p>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-2">
              {shareableMessages.map((m) => {
                const checked = selectedIds.has(m.id);
                return (
                  <label
                    key={m.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition ${
                      checked ? "bg-white shadow-2xs" : "opacity-60 hover:opacity-90"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleId(m.id)}
                      className="h-3.5 w-3.5 shrink-0 rounded accent-amber-500"
                    />
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        m.role === "user"
                          ? "bg-sky-100 text-sky-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {m.role === "user" ? (isEn ? "You" : "Bạn") : botName}
                    </span>
                    <span className="truncate text-slate-700">{m.content}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
          <button
            type="button"
            disabled={!blob || rendering}
            onClick={() => void handleCopyImage()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copied
              ? isEn
                ? "Copied!"
                : "Đã chép"
              : isEn
              ? "Copy"
              : "Sao chép"}
          </button>

          <button
            type="button"
            disabled={!blob || rendering}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-950 transition hover:bg-amber-100 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {isEn ? "Download PNG" : "Tải ảnh PNG"}
          </button>

          <button
            type="button"
            disabled={!blob || rendering}
            onClick={() => void handleNativeShare()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-xs transition hover:bg-amber-300 disabled:opacity-50"
          >
            <Share2 className="h-3.5 w-3.5" />
            {isEn ? "Share" : "Chia sẻ"}
          </button>
        </div>
      </div>
    </div>
  );
}
