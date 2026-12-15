/*
 * The free allowance of trip-chat changes (M4). A trip gets a number of applied changes for free;
 * after that, applying another needs a trip pass. Questions stay free (the AI rate limits still
 * apply). An undone change still counts, so undo can't win changes back. Manual swaps on the trip
 * page are not chat changes and are not counted.
 */

/** The launch plan's starting point, to revisit after two weeks of beta data. */
export const DEFAULT_FREE_EDITS = 10;

export type EditAllowance = {
  freeEdits: number;
  editsUsed: number;
  /** Free changes still to use; null with a pass (no limit). */
  editsLeft: number | null;
  hasPass: boolean;
};

export function editAllowance(editsUsed: number, freeEdits: number, hasPass: boolean): EditAllowance {
  return {
    freeEdits,
    editsUsed,
    editsLeft: hasPass ? null : Math.max(0, freeEdits - editsUsed),
    hasPass,
  };
}

export function canApplyEdit(allowance: EditAllowance): boolean {
  return allowance.hasPass || (allowance.editsLeft ?? 0) > 0;
}

/** The allowance from configuration (FREE_EDITS_PER_TRIP), or the default when unset or invalid. */
export function freeEditsFrom(value: string | undefined): number {
  const n = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 1000 ? n : DEFAULT_FREE_EDITS;
}

/**
 * Whether the limit applies (the EDIT_LIMIT setting, per Netlify site). Off unless set to "on": with
 * no way to buy a pass yet, travellers can't be stopped at the limit. Set it when checkout exists.
 */
export function editLimitOn(value: string | undefined): boolean {
  return (value || "").trim().toLowerCase() === "on";
}
