"use client";

import { useState } from "react";
import { ASK_MAX_LENGTH } from "@/client/ask";

/** The phone Live tab's ask box (design, phone page 2): one line, then the Ask tab takes over. */
export function LiveAskBox({
  onAsk,
  offline = false,
}: {
  onAsk: (question: string) => void;
  /** No network: asking needs the server, so the box waits. */
  offline?: boolean;
}) {
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (offline || !text.trim()) return;
        onAsk(text);
        setText("");
      }}
      className="card flex items-center gap-2 p-2 pl-2 focus-within:ring-2 focus-within:ring-focus"
      aria-label="Ask AI about this match"
    >
      <label className="min-w-0 grow">
        <span className="sr-only">Ask anything about this match</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={ASK_MAX_LENGTH}
          disabled={offline}
          placeholder={offline ? "You're offline right now" : "Ask anything about this match"}
          autoComplete="off"
          enterKeyHint="send"
          className="min-h-12 w-full rounded-xl bg-transparent px-2 text-base disabled:cursor-not-allowed"
        />
      </label>
      <button
        type="submit"
        disabled={offline || text.trim() === ""}
        className="btn btn-primary shrink-0 px-4 disabled:opacity-50"
      >
        Ask
      </button>
    </form>
  );
}
