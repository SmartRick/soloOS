import { useState, type CSSProperties } from "react";
import { LEGACY_LOGOS } from "./legacy-logo-data";
import { legacyPlatformName } from "./legacy-names";

export function LegacyLogo({
  platform,
  dark = false,
  size,
}: {
  platform: string;
  dark?: boolean;
  size?: number;
}) {
  const rawBase = String(platform).split("@")[0] ?? platform;
  const base = rawBase === "xiaohongshu" ? "xhs" : rawBase;
  const logo = LEGACY_LOGOS[base];
  const label = legacyPlatformName(base);
  const [imgFailed, setImgFailed] = useState(false);

  if (!logo) {
    return (
      <span
        className="lg"
        style={
          {
            "--bg": "#6e6e73",
            ...(size ? { "--s": `${size}px` } : {}),
          } as CSSProperties
        }
        aria-label={label}
      >
        <span className="lg-mono">{label.slice(0, 1)}</span>
      </span>
    );
  }

  return (
    <span
      className={dark && logo.dark ? "lg dark" : "lg"}
      style={
        {
          "--bg": logo.bg,
          ...(size ? { "--s": `${size}px` } : {}),
        } as CSSProperties
      }
      aria-label={label}
    >
      {logo.img && !imgFailed ? (
        <img src={logo.img} alt="" onError={() => setImgFailed(true)} />
      ) : logo.img && imgFailed ? (
        <span className="lg-mono">{label.slice(0, 1)}</span>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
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
