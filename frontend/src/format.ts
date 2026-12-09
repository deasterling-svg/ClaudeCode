const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")}-${MON[m - 1]}-${String(y).slice(2)}`;
}

export const toDay = (iso: string) => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400000);
export const fromDay = (day: number) => new Date(day * 86400000);
export const monthLabel = (d: Date) => `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
