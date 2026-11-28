import type { CSSProperties } from "react";
import { PLATFORM_LABELS } from "./ui";
import { LEGACY_LOGOS } from "./legacy-logo-data";

export function LegacyLogo({
  platform,
  dark = false,
}: {
  platform: string;
  dark?: boolean;
}) {
  const base = String(platform).split("@")[0] ?? platform;
  const logo = LEGACY_LOGOS[base];
  if (!logo) return null;
  return (
    <span
      className={dark && logo.dark ? "lg dark" : "lg"}
      style={{ "--bg": logo.bg } as CSSProperties}
      aria-label={PLATFORM_LABELS[base] ?? base}
    >
      {logo.img ? (
        <img src={logo.img} alt="" />
      ) : (
        <svg viewBox="0 0 24 24">
          {logo.stroke ? (
            <path
              d={logo.stroke}
              fill="none"
              stroke="#fff"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          ) : (
            <path d={logo.d} fill="#fff" />
          )}
        </svg>
      )}
    </span>
  );
}
