"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthProvider";

/**
 * The header's account action. Signed out: "Sign in" (opens the sheet; a plain link to
 * /login before the page has run). Signed in: their first name, with "Sign out" underneath.
 */
export function AccountButton() {
  const { session, requireSignIn, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !box.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (!session) {
    return (
      <Link
        href="/login"
        onClick={(event) => {
          if (session === null) {
            event.preventDefault();
            requireSignIn({ mode: "signin" });
          }
        }}
        className="btn btn-secondary text-sm"
      >
        Sign in
      </Link>
    );
  }

  const firstName = session.user.name.split(/\s+/)[0] ?? session.user.name;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="btn btn-secondary max-w-36 gap-2 text-sm"
      >
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-xs font-black text-brand-ink"
        >
          {firstName.charAt(0).toUpperCase()}
        </span>
        <span className="truncate">{firstName}</span>
        <span className="sr-only">, account</span>
      </button>
      {open && (
        <div className="card absolute top-full right-0 z-40 mt-2 w-64 p-4">
          <p className="text-sm text-ink-muted">Signed in as</p>
          <p className="truncate font-bold">{session.user.name}</p>
          <p className="truncate text-sm text-ink-muted">{session.user.email}</p>
          {session.user.role === "admin" && (
            <Link
              href="/admin"
              onClick={() => setOpen(false)}
              className="btn btn-secondary mt-3 w-full"
            >
              ⚙️ Admin settings
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              signOut();
            }}
            className="btn btn-secondary mt-3 w-full"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
