/**
 * Where to go after signing in on /login. Only paths on this site: "//evil.com" and
 * "https://…" would send fans to another site (an open redirect), so they become "/".
 */
export function safeNextPath(value: string | string[] | undefined): string {
  const next = Array.isArray(value) ? value[0] : value;
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  return next;
}
