import { useState } from "react";

type CoverProps = { src?: string | null; className?: string; alt?: string };

function CoverImage({ src, className, alt = "" }: CoverProps) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className={className} aria-hidden="true" />;
  return (
    <img className={className} src={src} alt={alt} loading="lazy"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  );
}

// A new source gets fresh error state, including when a list row is reused.
export function Cover({ src, className = "post-cover", alt }: CoverProps) {
  return <CoverImage key={src} src={src} className={className} alt={alt} />;
}
