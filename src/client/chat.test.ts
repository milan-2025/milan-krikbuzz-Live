import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@/shared/types";
import { ApiError } from "./api";
import {
  CHAT_KEPT,
  chatLines,
  EMPTY_CHAT,
  fansHere,
  initials,
  sendProblem,
  slowDown,
  timeAgo,
  withMessages,
  withStand,
  type WicketMark,
} from "./chat";

const at = (s: number) => new Date(Date.UTC(2026, 11, 22, 10, 0, s)).toISOString();
const msg = (id: string, s: number, text = id): ChatMessage => ({
  id,
  userId: "u",
  name: "Asha",
  text,
  createdAt: at(s),
});

describe("withStand / withMessages", () => {
  it("merges batches by id, oldest first, so a message seen twice shows once", () => {
    let state = withStand(EMPTY_CHAT, "C", 1842);
    state = withMessages(state, "C", [msg("b", 2), msg("a", 1)]);
    state = withMessages(state, "C", [msg("b", 2), msg("c", 3)]);
    expect(state.messages.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(state).toMatchObject({ stand: "C", fans: 1842 });
  });

  it("returns the same state when nothing is new (no re-render)", () => {
    const state = withMessages(withStand(EMPTY_CHAT, "A", 1), "A", [msg("a", 1)]);
    expect(withMessages(state, "A", [msg("a", 1)])).toBe(state);
  });

  it("ignores another stand's batch, and starts fresh in a new stand", () => {
    let state = withMessages(withStand(EMPTY_CHAT, "A", 3), "A", [msg("a", 1)]);
    expect(withMessages(state, "B", [msg("x", 2)])).toBe(state);
    state = withStand(state, "A", 4);
    expect(state.messages).toHaveLength(1);
    state = withStand(state, "B", 1);
    expect(state).toEqual({ stand: "B", fans: 1, messages: [] });
  });

  it(`keeps the newest ${CHAT_KEPT}`, () => {
    const many = Array.from({ length: CHAT_KEPT + 10 }, (_, i) =>
      msg(`m${String(i).padStart(3, "0")}`, i),
    );
    const state = withMessages(withStand(EMPTY_CHAT, "A", 1), "A", many);
    expect(state.messages).toHaveLength(CHAT_KEPT);
    expect(state.messages[0]!.id).toBe("m010");
  });
});

describe("chatLines", () => {
  const wicket = (seq: number, s: number): WicketMark => ({ seq, at: at(s), label: `W ${seq}` });

  it("puts each wicket divider where it fell among the messages", () => {
    const lines = chatLines(
      [msg("a", 10), msg("b", 20), msg("c", 30)],
      [wicket(1, 15), wicket(2, 40)],
    );
    expect(lines.map((l) => (l.kind === "message" ? l.message.id : l.wicket.label))).toEqual([
      "a",
      "W 1",
      "b",
      "c",
      "W 2",
    ]);
  });

  it("skips wickets from before the oldest message, and shows nothing with no messages", () => {
    expect(chatLines([msg("a", 10)], [wicket(1, 5)]).map((l) => l.kind)).toEqual(["message"]);
    expect(chatLines([], [wicket(1, 5)])).toEqual([]);
  });
});

describe("words on screen", () => {
  it("timeAgo", () => {
    const now = Date.parse(at(0)) + 0;
    expect(timeAgo(at(0), now + 30_000)).toBe("now");
    expect(timeAgo(at(0), now + 61_000)).toBe("1 min");
    expect(timeAgo(at(0), now + 12 * 60_000)).toBe("12 min");
    expect(timeAgo(at(0), now + 2 * 3_600_000)).toBe("2 hr");
    // A clock a little behind the server still says "now".
    expect(timeAgo(at(10), now)).toBe("now");
  });

  it("initials", () => {
    expect(initials("Rohit Kumar")).toBe("RK");
    expect(initials("neha")).toBe("N");
    expect(initials("Sana van Dyk")).toBe("SD");
    expect(initials("  ")).toBe("?");
  });

  it("fansHere and slowDown", () => {
    expect(fansHere(1842)).toBe("1,842 fans here");
    expect(fansHere(1)).toBe("1 fan here");
    expect(slowDown(6)).toBe("Slow down — you can send another message in 6 seconds.");
    expect(slowDown(0.4)).toBe("Slow down — you can send another message in 1 second.");
  });
});

describe("sendProblem", () => {
  const now = 1_000_000;
  it("turns API errors into plain outcomes", () => {
    expect(sendProblem(new ApiError(429, "rate_limited", "x", 6), now)).toEqual({
      kind: "slow_down",
      until: now + 6_000,
    });
    expect(
      sendProblem(new ApiError(422, "message_blocked", "Please keep it friendly"), now),
    ).toEqual({
      kind: "blocked",
      message: "Please keep it friendly",
    });
    expect(sendProblem(new ApiError(401, "unauthorized", "x"), now)).toEqual({
      kind: "sign_in_again",
    });
    expect(
      sendProblem(new ApiError(400, "validation_error", "text: Please type a message."), now),
    ).toEqual({ kind: "error", message: "Please type a message." });
    expect(sendProblem(new ApiError(0, "network_error", "x"), now)).toEqual({
      kind: "error",
      message: "Couldn't send your message. Please try again.",
    });
  });
});
