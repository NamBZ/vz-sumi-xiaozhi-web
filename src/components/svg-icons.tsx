import { memo } from "react";
import type { BotId } from "@/lib/xiaozhi-types";

interface FlagIconProps {
  botId: BotId;
  className?: string;
}

/** Crisp SVG flags so VI/EN render properly on Windows without OS flag-emoji issues. */
export const FlagIcon = memo(function FlagIcon({
  botId,
  className = "h-3.5 w-5",
}: FlagIconProps) {
  if (botId === "vi") {
    return (
      <svg
        viewBox="0 0 24 18"
        className={`inline-block shrink-0 rounded-[3px] shadow-2xs ring-1 ring-black/10 ${className}`}
        aria-hidden="true"
      >
        <rect width="24" height="18" fill="#da251d" />
        <polygon
          fill="#ffde00"
          points="12,3.4 13.4,7.6 17.8,7.6 14.2,10.2 15.6,14.4 12,11.8 8.4,14.4 9.8,10.2 6.2,7.6 10.6,7.6"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 18"
      className={`inline-block shrink-0 rounded-[3px] shadow-2xs ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <rect width="24" height="18" fill="#012169" />
      <path d="M0 0L24 18M24 0L0 18" stroke="#fff" strokeWidth="3.6" />
      <path d="M0 0L24 18M24 0L0 18" stroke="#c8102e" strokeWidth="1.8" />
      <path d="M12 0V18M0 9H24" stroke="#fff" strokeWidth="5.4" />
      <path d="M12 0V18M0 9H24" stroke="#c8102e" strokeWidth="3.2" />
    </svg>
  );
});

interface MascotSvgProps {
  emotion?: string;
  className?: string;
}

function renderFace(emotion: string) {
  switch (emotion) {
    case "happy":
    case "relaxed":
      return (
        <>
          <path
            d="M19 31Q23 25 27 31"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M37 31Q41 25 45 31"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M24 39Q32 47 40 39"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      );

    case "laughing":
      return (
        <>
          <path
            d="M19 27L26 31L19 34"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M45 27L38 31L45 34"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M23 38H41A9 9 0 0 1 23 38Z" fill="#991b1b" />
          <path d="M27 43Q32 40 37 43A6 6 0 0 1 27 43Z" fill="#fb7185" />
        </>
      );

    case "loving":
      return (
        <>
          <path
            d="M23 34C18 30 17 25 20 24C22 23 23 25 23 26C23 25 24 23 26 24C29 25 28 30 23 34Z"
            fill="#f43f5e"
          />
          <path
            d="M41 34C36 30 35 25 38 24C40 23 41 25 41 26C41 25 42 23 44 24C47 25 46 30 41 34Z"
            fill="#f43f5e"
          />
          <path
            d="M25 40Q32 46 39 40"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      );

    case "kissy":
      return (
        <>
          <circle cx="23" cy="30" r="3.4" fill="#1e293b" />
          <circle cx="24.2" cy="28.8" r="1.1" fill="#fff" />
          <path
            d="M37 30Q41 26 45 30"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M30 38C33 38 34 40 31 41C34 42 33 44 30 44"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M49 38C46.5 36 46 33.5 47.5 33C48.5 32.5 49 33.5 49 34C49 33.5 49.5 32.5 50.5 33C52 33.5 51.5 36 49 38Z"
            fill="#f43f5e"
          />
        </>
      );

    case "winking":
      return (
        <>
          <circle cx="23" cy="30" r="3.4" fill="#1e293b" />
          <circle cx="24.2" cy="28.8" r="1.1" fill="#fff" />
          <path
            d="M37 30Q41 26 45 30"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M25 39Q32 45 39 39"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      );

    case "funny":
    case "silly":
    case "delicious":
      return (
        <>
          <circle cx="23" cy="29" r="3.5" fill="#1e293b" />
          <circle cx="24.2" cy="27.8" r="1.1" fill="#fff" />
          <path
            d="M37 30Q41 26 45 30"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M24 39Q32 44 40 39"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M32 41.5V47A3.5 3.5 0 0 0 39 47V41"
            fill="#fb7185"
            stroke="#1e293b"
            strokeWidth="1.8"
          />
        </>
      );

    case "sad":
      return (
        <>
          <path d="M18 25L26 23" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M46 25L38 23" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="23" cy="31" r="3.2" fill="#1e293b" />
          <circle cx="41" cy="31" r="3.2" fill="#1e293b" />
          <path
            d="M26 44Q32 39 38 44"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path d="M45 36C45 38.5 47.5 40 45 42C42.5 40 45 38.5 45 36Z" fill="#38bdf8" />
        </>
      );

    case "crying":
      return (
        <>
          <path
            d="M19 30Q23 27 27 30"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M37 30Q41 27 45 30"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <rect x="20.5" y="32" width="4" height="11" rx="2" fill="#38bdf8" opacity="0.85" />
          <rect x="39.5" y="32" width="4" height="11" rx="2" fill="#38bdf8" opacity="0.85" />
          <path
            d="M26 45Q32 40 38 45"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </>
      );

    case "angry":
      return (
        <>
          <path d="M18 24L27 28" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />
          <path d="M46 24L37 28" stroke="#1e293b" strokeWidth="3" strokeLinecap="round" />
          <circle cx="23" cy="32" r="3.2" fill="#1e293b" />
          <circle cx="41" cy="32" r="3.2" fill="#1e293b" />
          <path
            d="M25 44Q32 39 39 44"
            fill="none"
            stroke="#1e293b"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      );

    case "surprised":
    case "shocked":
      return (
        <>
          <circle cx="23" cy="29" r="3.8" fill="#1e293b" />
          <circle cx="24.2" cy="27.8" r="1.2" fill="#fff" />
          <circle cx="41" cy="29" r="3.8" fill="#1e293b" />
          <circle cx="42.2" cy="27.8" r="1.2" fill="#fff" />
          <ellipse cx="32" cy="42" rx="4.2" ry="5.2" fill="#1e293b" />
        </>
      );

    case "thinking":
    case "confused":
      return (
        <>
          <path d="M18 24Q23 21 27 24" fill="none" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M37 25L45 23" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="24.5" cy="30" r="3.2" fill="#1e293b" />
          <circle cx="42.5" cy="30" r="3.2" fill="#1e293b" />
          <path
            d="M27 42Q32 40 37 42"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </>
      );

    case "cool":
    case "confident":
      return (
        <>
          <rect x="14" y="25" width="16" height="10" rx="4" fill="#0f172a" />
          <rect x="34" y="25" width="16" height="10" rx="4" fill="#0f172a" />
          <path d="M30 29H34" stroke="#0f172a" strokeWidth="2.8" />
          <path d="M17 28L21 28" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M37 28L41 28" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
          <path
            d="M26 42Q33 45 40 40"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </>
      );

    case "sleepy":
      return (
        <>
          <path
            d="M19 31Q23 34 27 31"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M37 31Q41 34 45 31"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="32" cy="42" r="3" fill="#1e293b" />
          <path
            d="M44 17H50L44 23H50"
            fill="none"
            stroke="#475569"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case "embarrassed":
      return (
        <>
          <circle cx="23" cy="30" r="3.2" fill="#1e293b" />
          <circle cx="24" cy="29" r="1" fill="#fff" />
          <circle cx="41" cy="30" r="3.2" fill="#1e293b" />
          <circle cx="42" cy="29" r="1" fill="#fff" />
          <ellipse cx="17" cy="36" rx="5" ry="3" fill="#fb7185" opacity="0.7" />
          <ellipse cx="47" cy="36" rx="5" ry="3" fill="#fb7185" opacity="0.7" />
          <path
            d="M28 41Q32 43 36 41"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </>
      );

    case "warning":
    case "cancel":
      return (
        <>
          <path d="M19 27L26 33M26 27L19 33" stroke="#1e293b" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M38 27L45 33M45 27L38 33" stroke="#1e293b" strokeWidth="2.8" strokeLinecap="round" />
          <path
            d="M26 43Q32 39 38 43"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </>
      );

    default:
      return (
        <>
          <circle cx="23" cy="30" r="3.5" fill="#1e293b" />
          <circle cx="24.2" cy="28.7" r="1.2" fill="#fff" />
          <circle cx="41" cy="30" r="3.5" fill="#1e293b" />
          <circle cx="42.2" cy="28.7" r="1.2" fill="#fff" />
          <path
            d="M26 39.5Q32 44.5 38 39.5"
            fill="none"
            stroke="#1e293b"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </>
      );
  }
}

/** Custom SVG mascot avatar with dynamic expressions matching XiaoZhi LLM emotions. */
export const MascotSvg = memo(function MascotSvg({
  emotion = "neutral",
  className = "h-8 w-8",
}: MascotSvgProps) {
  const key = emotion.toLowerCase().trim();
  const faceFill = key === "angry" ? "#fcd34d" : "#fde047";

  return (
    <svg
      viewBox="0 0 64 64"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Cute top chick tuft */}
      <path
        d="M30 10C28 4 34 3 34 9C37 5 41 8 36 12"
        fill="#facc15"
        stroke="#eab308"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Head */}
      <circle cx="32" cy="34" r="24" fill={faceFill} stroke="#eab308" strokeWidth="2.2" />
      {/* Subtle top highlight */}
      <ellipse cx="24" cy="20" rx="8" ry="4" fill="#fef9c3" opacity="0.65" />
      {/* Rosy cheeks */}
      <ellipse cx="16.5" cy="37" rx="4.2" ry="2.6" fill="#fda4af" opacity="0.6" />
      <ellipse cx="47.5" cy="37" rx="4.2" ry="2.6" fill="#fda4af" opacity="0.6" />
      {/* Dynamic facial expression */}
      {renderFace(key)}
    </svg>
  );
});
