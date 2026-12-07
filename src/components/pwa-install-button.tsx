"use client";

import { useEffect, useState } from "react";
import { Download, PlusSquare, Share, Smartphone, X } from "lucide-react";
import type { BotId } from "@/lib/xiaozhi-types";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface PwaInstallButtonProps {
  botId: BotId;
}

const COPY: Record<
  BotId,
  {
    installTitle: string;
    iosHeading: string;
    iosStep1: string;
    iosStep2: string;
    gotIt: string;
  }
> = {
  vi: {
    installTitle: "Cài đặt ứng dụng Sumi",
    iosHeading: "Cài Sumi lên Màn hình chính",
    iosStep1: "Nhấn nút Chia sẻ (Share) ở thanh công cụ Safari bên dưới.",
    iosStep2: "Chọn \"Thêm vào Màn hình chính\" (Add to Home Screen) rồi nhấn Thêm.",
    gotIt: "Đã hiểu",
  },
  en: {
    installTitle: "Install Sumi App",
    iosHeading: "Install Sumi on Home Screen",
    iosStep1: "Tap the Share button in Safari's toolbar below.",
    iosStep2: "Choose \"Add to Home Screen\" and tap Add.",
    gotIt: "Got it",
  },
};

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean(nav.standalone)
  );
}

function isIosSafariBrowser(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && !isOtherBrowser;
}

export function PwaInstallButton({ botId }: PwaInstallButtonProps) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(true);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    setIsStandalone(isStandaloneMode());
    setIsIosSafari(isIosSafariBrowser());

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setShowIosGuide(false);
    };

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const handleDisplayChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsStandalone(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    mediaQuery.addEventListener?.("change", handleDisplayChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
      mediaQuery.removeEventListener?.("change", handleDisplayChange);
    };
  }, []);

  if (isStandalone || (!deferredPrompt && !isIosSafari)) {
    return null;
  }

  const copy = COPY[botId];

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setDeferredPrompt(null);
        }
      } catch {
        // Ignore canceled prompt errors
      }
      return;
    }

    if (isIosSafari) {
      setShowIosGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        title={copy.installTitle}
        aria-label={copy.installTitle}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/60 text-slate-800 transition hover:bg-white"
      >
        <Download className="h-4 w-4" />
      </button>

      {showIosGuide ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-4 backdrop-blur-xs sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={copy.iosHeading}
          onClick={() => setShowIosGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-amber-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
                  <Smartphone className="h-4.5 w-4.5" />
                </span>
                <h2 className="text-sm font-bold text-slate-900">
                  {copy.iosHeading}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs leading-relaxed text-slate-600">
              <li className="flex items-start gap-2.5 rounded-xl bg-amber-50/70 p-2.5">
                <Share className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                <span>{copy.iosStep1}</span>
              </li>
              <li className="flex items-start gap-2.5 rounded-xl bg-amber-50/70 p-2.5">
                <PlusSquare className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>{copy.iosStep2}</span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="mt-4 w-full rounded-full bg-amber-400 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
            >
              {copy.gotIt}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
