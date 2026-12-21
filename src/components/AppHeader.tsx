import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle";

/**
 * The app header on every page: the Krikbuzz mark + name on the left (a link home), the
 * theme toggle and the account action on the right. Sticky and glassy, so content scrolls under it.
 */
export function AppHeader({ action, sticky = true }: { action?: ReactNode; sticky?: boolean }) {
  return (
    <header className={`glass z-30 border-b border-line ${sticky ? "sticky top-0" : ""}`}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4">
        <Link
          href="/"
          className="flex min-h-12 items-center gap-2.5 rounded-xl pr-2"
          aria-label="Krikbuzz Live, home"
        >
          <LogoMark />
          <span className="text-xl font-extrabold tracking-tight">
            Krik<span className="text-brand-text">buzz</span>
          </span>
        </Link>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          {action ?? <SignInLink />}
        </div>
      </div>
    </header>
  );
}

function LogoMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-9 place-items-center rounded-xl text-lg font-black text-[#03140b] shadow-card"
      style={{ background: "linear-gradient(135deg, #2ee68a, #ffc83d)" }}
    >
      K
    </span>
  );
}

/** Watching needs no login (§10); this is for predicting, chatting and asking. */
function SignInLink() {
  return (
    <Link href="/login" className="btn btn-secondary text-sm">
      Sign in
    </Link>
  );
}
