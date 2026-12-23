import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { isInternalRequest } from "./internal";

const from = (remoteAddress: string | undefined, headers: Record<string, string> = {}) =>
  isInternalRequest({ headers, socket: { remoteAddress } } as unknown as IncomingMessage);

describe("isInternalRequest", () => {
  it.each([
    "127.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "10.0.0.2",
    "::ffff:172.18.0.5",
    "192.168.1.9",
    "fd00::1",
  ])("lets %s in", (address) => expect(from(address)).toBe(true));

  it.each(["8.8.8.8", "::ffff:8.8.8.8", "172.32.0.1", "2606:4700::1111", "", undefined])(
    "keeps %s out",
    (address) => expect(from(address)).toBe(false),
  );

  it("keeps out anything that came through a proxy, whatever address it claims", () => {
    expect(from("172.18.0.5", { "x-forwarded-for": "8.8.8.8" })).toBe(false);
    expect(from("172.18.0.5", { "x-forwarded-for": "127.0.0.1" })).toBe(false);
    expect(from("172.18.0.5", { "x-forwarded-for": "" })).toBe(false);
    expect(from("127.0.0.1", { forwarded: "for=10.0.0.1" })).toBe(false);
  });
});
