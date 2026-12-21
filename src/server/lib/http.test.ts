import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError } from "./errors";
import { clientIp, readJson } from "./http";

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/x", { method: "POST", body, headers });

describe("readJson", () => {
  const schema = z.object({ text: z.string() });

  it("parses and validates", async () => {
    expect(await readJson(post('{"text":"hi"}'), schema)).toEqual({ text: "hi" });
  });

  it("400 validation_error for bad JSON", async () => {
    await expect(readJson(post("{nope"), schema)).rejects.toMatchObject({
      code: "validation_error",
      status: 400,
    });
    await expect(readJson(post(""), schema)).rejects.toBeInstanceOf(AppError);
  });

  it("throws the zod error for a bad shape", async () => {
    await expect(readJson(post('{"text":1}'), schema)).rejects.toBeInstanceOf(z.ZodError);
  });
});

describe("clientIp", () => {
  it("takes the first X-Forwarded-For entry", () => {
    expect(clientIp(post("", { "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientIp(post("", { "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientIp(post(""))).toBe("unknown");
  });
});
