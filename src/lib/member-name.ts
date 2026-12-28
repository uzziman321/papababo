/**
 * Formats a parishioner's or staff member's display name with their Christian name
 * (የክርስትና ስም) first, followed by their normal name in parentheses when both exist
 * and are distinct. Avoids duplication when Christian name is empty or matches full name.
 */
export function formatNameWithChristianName(
  christianName?: string | null,
  fullName?: string | null,
): string {
  const c = (christianName ?? '').trim();
  const f = (fullName ?? '').trim();
  if (!c) return f;
  if (!f) return c;
  if (c.toLowerCase() === f.toLowerCase()) return c;
  return `${c} (${f})`;
}

/**
 * Strips control characters and collapses whitespace for user-entered names.
 */
export function sanitizePersonName(raw?: string | null): string {
  return (raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
