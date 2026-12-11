// Reads cookies from the raw Cookie header. We only need to read one cookie,
// so this replaces the cookie-parser dependency. (Express can already *set*
// cookies with res.cookie; only reading needs a parser.)
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined; // malformed %-encoding: treat as no cookie
    }
  }
  return undefined;
}
