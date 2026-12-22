"use client";

import { useState } from "react";
import { ASK_MAX_LENGTH } from "@/client/ask";

/** The phone Live tab's ask box (design, phone page 2): one line, then the Ask tab takes over. */
export function LiveAskBox({ onAsk }: { onAsk: (question: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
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
          placeholder="Ask anything about this match"
          autoComplete="off"
          enterKeyHint="send"
          className="min-h-12 w-full rounded-xl bg-transparent px-2 text-base"
        />
      </label>
      <button
        type="submit"
        disabled={text.trim() === ""}
        className="btn btn-primary shrink-0 px-4 disabled:opacity-50"
      >
        Ask
      </button>
    </form>
  );
}
