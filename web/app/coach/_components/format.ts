import type { Mode } from "@/lib/results";

// Dates render on the server (UTC on Vercel), so pin the program's time zone.
const TIME_ZONE = "America/New_York";

export const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: TIME_ZONE, weekday: "short", month: "short", day: "numeric" });
export const pct = (value: number | null) => (value == null ? "—" : `${value}%`);
export const styleName = (mode: Mode) => (mode === "live" ? "Live" : "Solo");
