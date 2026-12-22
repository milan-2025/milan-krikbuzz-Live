import { afterEach, describe, expect, it } from "vitest";
import type { ChatMessage, ServerMessage } from "@/shared/types";
import { baseUrl, baseUrlB, fanToken, postJson } from "../support/http";
import { TestSocket } from "../support/ws-client";

type ErrorBody = { error: { code: string; message: string } };
type Chat = Extract<ServerMessage, { type: "chat" }>;
type Stand = Extract<ServerMessage, { type: "stand" }>;

const sockets: TestSocket[] = [];
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
});

const chat = (body: unknown, token?: string, id = "demo") =>
  postJson<{ message: ChatMessage } & ErrorBody>(`/api/matches/${id}/chat`, body, { token });
const isStand = (m: ServerMessage): m is Stand => m.type === "stand";
const isChatWith =
  (id: string) =>
  (m: ServerMessage): m is Chat =>
    m.type === "chat" && m.messages.some((message) => message.id === id);

async function connect(url: string, query: Record<string, string | number>) {
  const socket = await TestSocket.open(url, query);
  sockets.push(socket);
  return socket;
}

describe("POST /api/matches/:id/chat (§6, §8 M5)", () => {
  it("201 with exactly { message: { id, userId, name, text, createdAt } }, text trimmed", async () => {
    const { status, body } = await chat({ text: "  What a catch! 👏  " }, await fanToken());
    expect(status).toBe(201);
    expect(Object.keys(body)).toEqual(["message"]);
    expect(Object.keys(body.message).sort()).toEqual(
      ["createdAt", "id", "name", "text", "userId"].sort(),
    );
    expect(body.message).toMatchObject({ name: "Fan", text: "What a catch! 👏" });
    expect(typeof body.message.id).toBe("string");
    expect(typeof body.message.userId).toBe("string");
    expect(Date.parse(body.message.createdAt)).not.toBeNaN();
  });

  it("keeps text as plain text: markup is stored and sent back as typed", async () => {
    const { status, body } = await chat(
      { text: "<b>bold</b> & <i>not html</i>" },
      await fanToken(),
    );
    expect(status).toBe(201);
    expect(body.message.text).toBe("<b>bold</b> & <i>not html</i>");
  });

  it("422 message_blocked for abuse, links and phone numbers", async () => {
    const fan = await fanToken();
    for (const text of [
      "you chutiya",
      "fuck this",
      "free tips www.example.com",
      "call 9876543210",
    ]) {
      const { status, body } = await chat({ text }, fan);
      expect([text, status, body.error.code]).toEqual([text, 422, "message_blocked"]);
      expect(body.error.message.length).toBeGreaterThan(0);
    }
  });

  it("422 message_blocked when the LLM check blocks what the local check let through", async () => {
    // The test servers run the mock AI, which blocks any message containing "mock-block".
    const { status, body } = await chat({ text: "a polite mock-block message" }, await fanToken());
    expect([status, body.error.code]).toEqual([422, "message_blocked"]);
    expect(body.error.message).toBe("That message wasn't allowed. Please keep it friendly 🙏");
  });

  it("429 rate_limited with Retry-After on the 6th message within 10s", async () => {
    const fan = await fanToken();
    for (let i = 1; i <= 5; i++) {
      expect((await chat({ text: `message ${i}` }, fan)).status).toBe(201);
    }
    const sixth = await chat({ text: "message 6" }, fan);
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("rate_limited");
    const retryAfter = Number(sixth.res.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    // Another fan is not held back.
    expect((await chat({ text: "hello" }, await fanToken())).status).toBe(201);
  });

  it("400 validation_error for an empty, too long or missing text", async () => {
    const fan = await fanToken();
    for (const body of [{ text: "   " }, { text: "x".repeat(281) }, {}, { text: 5 }]) {
      const res = await chat(body, fan);
      expect([body, res.status, res.body.error.code]).toEqual([body, 400, "validation_error"]);
    }
    // Exactly 280 characters is fine (varied text, so the repeat check doesn't catch it).
    const longest =
      Array.from({ length: 100 }, (_, i) => `r${i}`)
        .join(" ")
        .slice(0, 279) + "!";
    expect(longest).toHaveLength(280);
    expect((await chat({ text: longest }, fan)).status).toBe(201);
  });

  it("401 unauthorized without a valid token", async () => {
    for (const token of [undefined, "not-a-token"]) {
      const { status, body } = await chat({ text: "hi" }, token);
      expect(status).toBe(401);
      expect(body.error.code).toBe("unauthorized");
    }
  });

  it("404 not_found for an unknown match", async () => {
    const { status, body } = await chat({ text: "hi" }, await fanToken(), "no-such-match");
    expect(status).toBe(404);
    expect(body.error.code).toBe("not_found");
  });
});

describe("chat over WebSocket (§7, §11.4 point 5)", () => {
  it("tells a fan their stand right after connecting", async () => {
    const socket = await connect(baseUrl(), { matchId: "demo" });
    const stand = await socket.waitFor(isStand);
    expect(stand.stand).toMatch(/^[A-Z]+$/);
    expect(stand.fans).toBeGreaterThanOrEqual(1);
  });

  it("delivers a message to the sender's stand in a { type, stand, messages } batch", async () => {
    const fan = await fanToken();
    const socket = await connect(baseUrl(), { matchId: "demo", token: fan });
    const { stand } = await socket.waitFor(isStand);
    const { body } = await chat({ text: "Come on!" }, fan);
    const batch = await socket.waitFor(isChatWith(body.message.id));
    expect(batch.stand).toBe(stand);
    expect(batch.messages).toContainEqual(body.message);
  });

  it("sends the stand's recent messages to a fan who connects later", async () => {
    const fan = await fanToken();
    const { body } = await chat({ text: "Anyone here?" }, fan);
    const socket = await connect(baseUrl(), { matchId: "demo", token: fan });
    await socket.waitFor(isChatWith(body.message.id));
  });

  it.skipIf(!baseUrlB())("reaches a fan on the other app copy", async () => {
    const fan = await fanToken();
    const onB = await connect(baseUrlB(), { matchId: "demo", token: fan });
    await onB.waitFor(isStand);
    const { body } = await chat({ text: "Hello from copy A" }, fan);
    expect(body.message.text).toBe("Hello from copy A");
    await onB.waitFor(isChatWith(body.message.id));
  });
});
