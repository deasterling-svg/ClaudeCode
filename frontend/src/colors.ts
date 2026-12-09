// Categorical slots (validated reference palette), assigned to trade groups in a fixed order.
// Color follows the group, never its rank, so filtering never repaints a group.
export const GROUP_ORDER = [
  "MEP & Fire",
  "Interiors",
  "Structure",
  "Envelope",
  "Sitework",
  "Specialties & Equipment",
  "General & Admin",
];
const SLOTS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)",
  "var(--series-5)", "var(--series-6)", "var(--series-7)"];

export const groupColor = (group: string | undefined): string => {
  const i = group ? GROUP_ORDER.indexOf(group) : -1;
  return i >= 0 ? SLOTS[i] : "var(--series-none)";
};
