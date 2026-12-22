/**
 * The number guard (§14: "never let the AI produce numbers that don't come from data"), shared
 * by commentary, Ask and summaries. A number in the AI's text is allowed only if the same number
 * appears in the facts it was given. Devanagari digits (१२) count as the digits they stand for.
 */

const NUMBER = /\d+(?:\.\d+)?/g;
const DEVANAGARI_ZERO = 0x0966;

function asciiDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - DEVANAGARI_ZERO));
}

/** Every number written in `text` ("12.4", "1/14" → "1", "14"). */
export function numbersIn(text: string): string[] {
  return asciiDigits(text).match(NUMBER) ?? [];
}

/** The numbers in `text` that are not in `facts` (empty = the text passes). */
export function unknownNumbers(text: string, facts: unknown): string[] {
  const allowed = new Set(numbersIn(JSON.stringify(facts)));
  return [...new Set(numbersIn(text).filter((n) => !allowed.has(n)))];
}
