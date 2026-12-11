import { useId } from "react";

/**
 * The Battuta logo: a location-pin bird in a hat.
 *
 * `variant="color"` (default) draws the full-colour logo. `variant="mono"` draws it in
 * `currentColor` with the eye knocked out, for small marks on a coloured background (for
 * example white on the purple chat avatar).
 */
export default function BrandMark({
  className,
  size = 32,
  variant = "color",
}: {
  className?: string;
  size?: number;
  variant?: "color" | "mono";
}) {
  const maskId = useId();

  // The artwork spans x 7..80 and y -2..96; this square viewBox centres it.
  const viewBox = "-6.5 -3 100 100";
  const pin = "M50 96 C50 96 20 64 20 44 A30 30 0 0 1 80 44 C80 64 50 96 50 96 Z";
  const beak = "M21.5 38 L7 44 L21.5 50 Z";
  const crown = "M36 13 Q36 -2 50 -2 Q64 -2 64 13 Z";

  if (variant === "mono") {
    return (
      <svg className={className} width={size} height={size} viewBox={viewBox} fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <mask id={maskId}>
          <rect x="-10" y="-10" width="120" height="120" fill="white" />
          <circle cx="50" cy="44" r="12" fill="black" />
        </mask>
        <path d={pin} mask={`url(#${maskId})`} />
        <circle cx="45" cy="44" r="4.5" />
        <path d={beak} />
        <rect x="22" y="12" width="56" height="5" rx="2.5" />
        <path d={crown} />
      </svg>
    );
  }

  return (
    <svg className={className} width={size} height={size} viewBox={viewBox} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d={pin} fill="#6155CC" />
      <path d={beak} fill="#FFC24B" />
      <circle cx="50" cy="44" r="12" fill="#FFFFFF" />
      <circle cx="45" cy="44" r="4.5" fill="#1E1A3D" />
      <rect x="22" y="12" width="56" height="5" rx="2.5" fill="#3A2F8A" />
      <path d={crown} fill="#3A2F8A" />
    </svg>
  );
}
