import { useSyncExternalStore } from "react";
import { guessesKey, readGuesses, withGuess, type SavedGuess } from "./predict";

/** This fan's accepted guesses for a match, kept in localStorage (and shared across tabs). */
const EVENT = "krikbuzz:guesses";
const memory = new Map<string, string>();

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function saveGuess(matchId: string, userId: string, guess: SavedGuess): void {
  const key = guessesKey(matchId, userId);
  const raw = JSON.stringify(withGuess(readGuesses(readRaw(key)), guess));
  try {
    localStorage.setItem(key, raw);
  } catch {
    memory.set(key, raw);
  }
  window.dispatchEvent(new Event(EVENT));
}

const cache = new Map<string, { raw: string | null; list: SavedGuess[] }>();
const EMPTY: SavedGuess[] = [];

function snapshot(key: string | null): SavedGuess[] {
  if (!key) return EMPTY;
  const raw = readRaw(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.list;
  const list = readGuesses(raw);
  cache.set(key, { raw, list });
  return list;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Newest first. Empty when signed out or while rendering on the server. */
export function useGuesses(matchId: string, userId: string | null | undefined): SavedGuess[] {
  const key = userId ? guessesKey(matchId, userId) : null;
  return useSyncExternalStore(
    subscribe,
    () => snapshot(key),
    () => EMPTY,
  );
}
