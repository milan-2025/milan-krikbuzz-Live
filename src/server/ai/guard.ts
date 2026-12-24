/**
 * The number guard (§14: "never let the AI produce numbers that don't come from data"), shared
 * by commentary, Ask and summaries. Commentary also has a detail guard, below. A number in the AI's text is allowed only if the same number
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

/**
 * Details of a delivery that are never recorded, so commentary can't know them: the line and
 * length, the kind of ball, the shot, where the ball went, what the fielders or crowd did.
 */
const UNRECORDED: RegExp[] = [
  // How it was bowled.
  /\b(yorkers?|bouncers?|full[- ]toss(es)?|half[- ]volleys?|googl(y|ies)|doosras?|slower|short[- ](ball|pitched)|(good|back of a|short of a) length|full(er)? (ball|delivery|length)|in-?swing(er|ing)?|out-?swing(er|ing)?|seam(s|ing)?|spin(s|ning)?|tight line|line and length)\b/,
  /\b(leg|off)[- ](side|stump|cutter|spin|break)\b|\boutside (off|leg)\b|\bdown leg\b|\bstray(s|ed|ing)?\b|\bloose\b|\btempting\b|\bwide of the mark\b/,
  // The shot.
  /\b(driv(e|es|en|ing)|drove|cuts?|pull(s|ed)?|hook(s|ed)?|sweeps?|swept|flick(s|ed)?|glanc(es?|ed)|nudg(es?|ed|ing)|nurdl(es?|ed)|push(es|ed)?|tap(s|ped)?|tuck(s|ed)?|work(s|ed|ing) (it|one|the ball|away|off)|punch(es|ed)?|slog(s|ged)?|loft(s|ed)?|steer(s|ed)?|dab(s|bed)?|clip(s|ped)?|edg(es?|ed)|defen(ds?|ded|ding|ce|se|sive)|block(s|ed)?|leaves (it|the ball)|shoulders arms|miss(es|ed)?|front foot|back foot|down the (track|pitch|ground|wicket))\b/,
  // Claims about other balls or totals, which the AI can't know from this one.
  /\boff the mark\b|\bfree[- ](hit|delivery|ball)\b|\bout for \d|\b(keeps?|kept|rotat(es?|ed)|retains?) (the )?strike\b|\bover ends\b|\b(gets|got) one past\b|\bin a row\b|\bback[- ]to[- ]back\b|\bconsecutive\b/,
  // Where it went and who was there.
  /\b(gaps?|covers?|(cover|backward) point|past point|mid-?wicket|mid-?(on|off)|slips?|gully|third man|(fine|square|long) leg|long-?(on|off)|the deep|in the deep|deep (cover|square|mid)|outfield|infield|fielders?|crowds?|fans|stands|div(es?|ing)|direct hit|straight back)\b/,
];
/** Said truthfully only when the ball data says so: "pads" for an lbw, the keeper for a stumping. */
const KNOWN_ONLY_FOR: Array<{ words: RegExp; when: string[] }> = [
  { words: /\bpad(s|ded)?\b/, when: ["lbw", "legbye"] },
  { words: /\b(wicket-?)?keepers?\b/, when: ["stumped", "bye"] },
  { words: /\bstrikes?\b/, when: ["bowled", "caught", "lbw", "runout", "stumped"] },
];

/**
 * Details in `text` that nobody recorded (empty = the text passes). `known` is how the wicket
 * fell and the kind of extra; `names` are left out first, so a player's name never counts.
 */
export function inventedDetails(
  text: string,
  known: readonly string[] = [],
  names: ReadonlyArray<string | null | undefined> = [],
): string[] {
  let plain = text;
  for (const name of names) {
    for (const word of (name ?? "").split(/\s+/)) {
      if (word.length > 2) plain = plain.replaceAll(word, "");
    }
  }
  plain = plain.toLowerCase();
  const found = UNRECORDED.map((words) => words.exec(plain)?.[0]);
  for (const { words, when } of KNOWN_ONLY_FOR) {
    if (!when.some((kind) => known.includes(kind))) found.push(words.exec(plain)?.[0]);
  }
  return found.filter((word) => word !== undefined);
}
