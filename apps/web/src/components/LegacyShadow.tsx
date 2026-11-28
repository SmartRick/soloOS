import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import mtCss from "../../../../src/web/mt.css?raw";
import tokenCss from "../../../../src/web/tokens.css?raw";

function scopedStyle(): string {
  const tokens = tokenCss.replace(/:root/g, ":host");
  const pageCss = mtCss
    .replace('@import "./tokens.css";', "")
    .replace(/:root/g, ":host")
    .replace(/\bhtml\s*,\s*body\b/g, ":host")
    .replace(/(^|[\n,}])body\s*\{/g, "$1:host{");
  return `${tokens}\n${pageCss}\n:host{display:block;position:relative;min-height:100%;isolation:isolate;}`;
}

/**
 * Renders React markup inside a shadow root with the original mt.css loaded
 * verbatim. This keeps the legacy class names and visual rules without
 * leaking them into the new workspace shell.
 */
export function LegacyShadow({ children }: { children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mount, setMount] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.replaceChildren();
    const style = document.createElement("style");
    style.textContent = scopedStyle();
    const container = document.createElement("div");
    container.className = "legacy-shadow-mount";
    root.append(style, container);
    setMount(container);
    return () => {
      setMount(null);
      root.replaceChildren();
    };
  }, []);

  return (
    <div ref={hostRef} className="legacy-shadow-host">
      {mount ? createPortal(children, mount) : null}
    </div>
  );
}
