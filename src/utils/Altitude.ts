// Altitude of the node. Since fw 4.41a the G register sends ALT = -1 when no altitude is set (ALT_UNSET);
// 0 and negative values are real altitudes. --setalt takes -1000 .. 40000 m, -1 clears the altitude.

export const ALT_UNSET = -1;
export const ALT_MIN = -1000;
export const ALT_MAX = 40000;

const known = (alt: unknown): alt is number => typeof alt === "number" && Number.isFinite(alt) && alt !== ALT_UNSET;

// text for the input field: empty when the node has no altitude
export const altFieldText = (alt: unknown): string => (known(alt) ? String(Math.round(alt)) : "");

// text for the Info tab
export const altInfoText = (alt: unknown): string => (known(alt) ? Math.round(alt) + " m" : "not set");

// value for --setalt from the field: whole metres in range, an empty field = -1 (not set), null = invalid
export const parseAltInput = (text: string): number | null => {
  const t = text.trim();
  if (t === "") return ALT_UNSET;
  if (!/^-?\d{1,5}$/.test(t)) return null;
  const alt = +t;
  return alt >= ALT_MIN && alt <= ALT_MAX ? alt : null;
};
