// Kept in its own module (no browser imports) so the plan-agent Netlify function can validate tip
// keys and build the tip prompt from the same list the app renders. Re-exported by cityTips.ts.
export const TIP_CATEGORIES: { key: string; label: string }[] = [
  { key: "safety", label: "safety" },
  { key: "what_to_have", label: "what to have" },
  { key: "where_to_eat", label: "where to eat" },
  { key: "local_culture", label: "local culture" },
  { key: "getting_around", label: "getting around" },
  { key: "money_payments", label: "money and payments" },
  { key: "language_basics", label: "language basics" },
  { key: "best_time_of_day", label: "best time of day for sightseeing" },
];

// Bilingual key convention: "getting_around" (English) pairs with "getting_around_ar" (Arabic) as
// a sibling key in the same flat CityTips object.
export function arabicKey(key: string): string {
  return `${key}_ar`;
}
