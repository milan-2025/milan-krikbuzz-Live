/**
 * The fixed Ask answers (§8 M6 b), shared so the page can tell them from answers built on the
 * match data: a refusal gets no "From stored ball data" note, a "try again" gets a button.
 */

/** §8 M6 b, word for word. */
export const REFUSAL =
  "Sorry, I can only answer questions about this match's stored data, and I don't have that.";
export const REFUSAL_HINDI =
  "माफ़ कीजिए, मैं सिर्फ़ इस मैच के स्टोर किए गए डेटा के बारे में बता सकता हूँ, और मेरे पास यह जानकारी नहीं है।";
export const SLOW_ANSWER =
  "Sorry, I couldn't get that answer in time. Please try again in a moment.";
export const BUSY_ANSWER = "Lots of fans are asking right now. Please try again in a few seconds.";
export const UNAVAILABLE_ANSWER = "Ask AI isn't available right now. Please try again later.";

export type AnswerKind = "data" | "refusal" | "try_again";

export function answerKind(answer: string): AnswerKind {
  if (answer === REFUSAL || answer === REFUSAL_HINDI) return "refusal";
  if (answer === SLOW_ANSWER || answer === BUSY_ANSWER || answer === UNAVAILABLE_ANSWER) {
    return "try_again";
  }
  return "data";
}
