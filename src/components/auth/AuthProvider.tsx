"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AuthMode } from "@/client/auth-form";
import { clearSession, useSession, type Session } from "@/client/session";
import dynamic from "next/dynamic";

// Loaded only when the sheet opens, so pages don't carry the form (and its checks) up front.
const AuthForm = dynamic(() => import("./AuthForm").then((m) => m.AuthForm), {
  ssr: false,
  loading: () => <p className="py-8 text-center text-ink-muted">Loading…</p>,
});

export interface AuthRequest {
  mode?: AuthMode;
  /** Shown under the title: why we're asking. */
  reason?: string;
  /** Runs once they're in, so the thing they tapped can carry on. */
  onSignedIn?: (session: Session) => void;
  /** Always show the sheet, even with a stored session (its token was just refused). */
  fresh?: boolean;
}

interface AuthContextValue {
  /** `undefined` until the page has run (the server can't know). */
  session: Session | null | undefined;
  /** "Sign in when needed": opens the sheet, unless they're already signed in. */
  requireSignIn: (request?: AuthRequest) => void;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth needs <AuthProvider>");
  return value;
}

/** Holds the session for the whole app and the one sign-in sheet. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const [request, setRequest] = useState<AuthRequest | null>(null);
  const [announce, setAnnounce] = useState("");

  const requireSignIn = useCallback(
    (next: AuthRequest = {}) => {
      if (session && !next.fresh) next.onSignedIn?.(session);
      else setRequest(next);
    },
    [session],
  );

  const signOut = useCallback(() => {
    clearSession();
    setAnnounce("You're signed out.");
  }, []);

  const value = useMemo(
    () => ({ session, requireSignIn, signOut }),
    [session, requireSignIn, signOut],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {request && (
        <AuthSheet
          // A new request starts a fresh form.
          request={request}
          onClose={() => setRequest(null)}
          onSignedIn={(signedIn) => {
            setRequest(null);
            setAnnounce(`You're in, ${signedIn.user.name}! 🎉`);
            request.onSignedIn?.(signedIn);
          }}
        />
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
    </AuthContext.Provider>
  );
}

/** A bottom sheet on phones, a centred dialog on bigger screens. Esc or "Not now" closes it. */
function AuthSheet({
  request,
  onClose,
  onSignedIn,
}: {
  request: AuthRequest;
  onClose: () => void;
  onSignedIn: (session: Session) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<AuthMode>(request.mode ?? "join");

  useEffect(() => {
    const dialog = ref.current;
    // Unmounting removes it from the top layer; closing here would fire onClose twice in dev.
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={mode === "signin" ? "Sign in" : "Join free"}
      onClose={onClose}
      onClick={(event) => {
        // A tap on the dimmed backdrop (the dialog itself, not its content) closes it.
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none animate-ball-in overflow-y-auto rounded-t-3xl bg-surface p-0 text-ink shadow-pop backdrop:bg-black/55 sm:m-auto sm:max-w-md sm:rounded-3xl"
    >
      <div className="p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="mb-4 flex items-center justify-between">
          <span aria-hidden="true" className="h-1.5 w-12 rounded-full bg-line sm:hidden" />
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="ml-auto min-h-12 rounded-xl px-3 font-semibold text-ink-muted hover:bg-surface-sunken"
          >
            Not now
          </button>
        </div>
        <AuthForm
          initialMode={request.mode}
          reason={request.reason}
          onSignedIn={onSignedIn}
          onModeChange={setMode}
        />
      </div>
    </dialog>
  );
}
