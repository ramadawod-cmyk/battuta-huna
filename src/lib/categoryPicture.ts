import {
  Building2,
  Camera,
  Car,
  ChefHat,
  Flower2,
  Landmark,
  Map,
  Moon,
  Mountain,
  Music,
  Palette,
  ShoppingBag,
  Sparkles,
  Trees,
  Utensils,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { ACTIVITY_TYPE_ACCENTS, ACTIVITY_TYPES, normalizeActivityType } from "./activityTypes";
import { CATEGORIES, CATEGORY_ACCENTS, normalizeCategory } from "./categories";

export type PictureAccent = "purple" | "orange" | "coral" | "teal";

const ICONS: Record<string, LucideIcon> = {
  "Sightseeing": Camera,
  "History": Landmark,
  "Art & Culture": Palette,
  "Spiritual": Sparkles,
  "Food & Market": Utensils,
  "Nature": Trees,
  "Neighbourhood": Map,
  "Architecture": Building2,
  "Beach & Swim": Waves,
  "Nightlife & Drinks": Moon,
  "Shopping": ShoppingBag,
  "Outdoor & Adventure": Mountain,
  "Food Experience": ChefHat,
  "Wellness & Relaxation": Flower2,
  "Day Trip": Car,
  "Live Entertainment": Music,
};

/**
 * The picture shown for a place with no photo: an icon and colour for its category. A stored
 * category can be a site category or an activity type, and is not always one of ours exactly.
 */
export function categoryPicture(category: string | null | undefined, kind?: "site" | "activity"): { icon: LucideIcon; accent: PictureAccent } {
  const raw = category ?? "";
  const key =
    CATEGORIES.includes(raw) || ACTIVITY_TYPES.includes(raw)
      ? raw
      : kind === "activity"
        ? normalizeActivityType(raw)
        : normalizeCategory(raw);
  return { icon: ICONS[key] ?? Camera, accent: CATEGORY_ACCENTS[key] ?? ACTIVITY_TYPE_ACCENTS[key] ?? "purple" };
}
