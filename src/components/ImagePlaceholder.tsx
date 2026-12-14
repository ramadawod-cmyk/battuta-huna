import { categoryPicture, type PictureAccent } from "../lib/categoryPicture";

const ACCENT_CLASSES: Record<PictureAccent, string> = {
  purple: "bg-secondary-purple/15 text-secondary-purple",
  orange: "bg-primary-orange/15 text-primary-orange",
  coral: "bg-error/15 text-error",
  teal: "bg-tertiary-teal/15 text-tertiary-teal",
};

/**
 * Fills an image box that has no photo. Given the place's category, shows that category's icon on
 * its colour, so a stop without a photo still looks deliberate; otherwise a plain map pin.
 */
export default function ImagePlaceholder({
  className = "",
  category,
  kind,
}: {
  className?: string;
  category?: string | null;
  kind?: "site" | "activity";
}) {
  if (category) {
    const { icon: Icon, accent } = categoryPicture(category, kind);
    return (
      // White underneath, so the tint shows its own colour rather than mixing with the box behind.
      <div className={`size-full bg-white ${className}`}>
        <div className={`flex items-center justify-center size-full ${ACCENT_CLASSES[accent]}`}>
          <Icon className="w-2/5 h-2/5" strokeWidth={1.75} aria-hidden="true" />
        </div>
      </div>
    );
  }
  return (
    <div className={`flex items-center justify-center size-full text-secondary-purple/25 ${className}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-2/5 h-2/5">
        <path d="M12 21s-7-7.2-7-12a7 7 0 1 1 14 0c0 4.8-7 12-7 12Z" strokeLinejoin="round" />
        <circle cx="12" cy="9" r="2.5" />
      </svg>
    </div>
  );
}
