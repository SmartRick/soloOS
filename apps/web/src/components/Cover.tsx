import { useState, type ReactNode } from "react";

type CoverProps = {
  src?: string | null;
  className?: string;
  alt?: string;
  fallback?: ReactNode;
};

function CoverImage({ src, className, alt = "", fallback }: CoverProps) {
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <div className={className} aria-hidden={fallback ? undefined : true}>
        {fallback}
      </div>
    );
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

// A new source gets fresh error state, including when a list row is reused.
export function Cover({
  src,
  className = "post-cover",
  alt,
  fallback,
}: CoverProps) {
  return (
    <CoverImage
      key={src}
      src={src}
      className={className}
      alt={alt}
      fallback={fallback}
    />
  );
}
