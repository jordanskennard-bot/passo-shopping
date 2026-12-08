"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * A product image through Next.js image optimisation, sized for its slot so
 * it never shifts the layout. If the optimised image fails (an image the
 * check has not reached yet, or the optimiser's quota), the shop's own file is
 * tried; if that fails too, a neutral placeholder is shown, never a broken image.
 */
export function ProductImage({
  src,
  alt,
  sizes,
  priority = false,
}: {
  src: string | null;
  alt: string;
  sizes: string;
  priority?: boolean;
}) {
  const optimise = process.env.NEXT_PUBLIC_IMAGE_OPTIMISE !== "0";
  const [stage, setStage] = useState<"optimised" | "original" | "failed">(src ? (optimise ? "optimised" : "original") : "failed");
  if (!src || stage === "failed") {
    return (
      <span className="placeholder" role="img" aria-label={alt ? `No image available for ${alt}` : "No image available"}>
        <svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true" focusable="false">
          <rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="9" cy="10" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M4 17l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </span>
    );
  }
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized={stage === "original"}
      referrerPolicy="no-referrer"
      onError={() => setStage(stage === "optimised" ? "original" : "failed")}
      style={{ objectFit: "contain" }}
    />
  );
}
