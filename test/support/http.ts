import { inject } from "vitest";

export function baseUrl(): string {
  return inject("baseUrl");
}

export async function getJson(
  path: string,
): Promise<{ status: number; body: unknown; res: Response }> {
  const res = await fetch(`${baseUrl()}${path}`);
  const body: unknown = await res.json();
  return { status: res.status, body, res };
}
