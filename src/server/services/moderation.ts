/**
 * The fast local chat check (§8 M5, moderation step 1): abuse in English, Hindi and Hinglish,
 * plus spam (links, phone numbers, repeated characters). It runs in microseconds on every
 * message. The LLM check (step 2) comes after it; when the LLM is slow or down, this decides.
 *
 * Lists are written in natural spelling; `squash` folds case, look-alike digits and stretched
 * letters ("Fuuuuck", "f4ck") the same way for the list and for the message.
 */

export type ModerationReason = "abuse" | "link" | "phone" | "repeated";

export type ModerationResult =
  { allowed: true } | { allowed: false; reason: ModerationReason; message: string };

/** What the fan sees with `422 message_blocked`. */
export const BLOCKED_MESSAGE: Record<ModerationReason, string> = {
  abuse: "That message wasn't allowed. Please keep it friendly 🙏",
  link: "Links aren't allowed in chat.",
  phone: "Phone numbers aren't allowed in chat.",
  repeated: "Please don't repeat the same thing over and over.",
};

/** Abusive anywhere inside a word: no ordinary word contains these. */
const ANYWHERE = [
  // English
  "fuck",
  "motherfucker",
  "bullshit",
  "bitch",
  "bastard",
  "asshole",
  "whore",
  "faggot",
  // Hinglish
  "madarchod",
  "maderchod",
  "madarchood",
  "behenchod",
  "behanchod",
  "bhenchod",
  "benchod",
  "chutiya",
  "chutiye",
  "chutia",
  "chootiya",
  "bhosdi",
  "bhosda",
  "bhosad",
  "bhosri",
  "gaandu",
  "gandu",
  "lavde",
  "lavda",
  "lawda",
  "lauda",
  "jhaatu",
  "jhantu",
  "harami",
  "haraami",
  "randibaaz",
  // Hindi (Devanagari)
  "मादरचोद",
  "मादरचौद",
  "बहनचोद",
  "बहनचौद",
  "भेनचोद",
  "बेहनचोद",
  "चूतिया",
  "चुतिया",
  "चूतिये",
  "भोसड़ी",
  "भोसडी",
  "भोसड़ा",
  "भोसड़ीके",
  "गांडू",
  "गाँडू",
  "रंडी",
  "हरामी",
  "हरामखोर",
  "लौड़ा",
  "लौडा",
  "लवड़ा",
  "लवडा",
  "झाटू",
];

/**
 * Abusive as a whole word (with a plain ending such as -s or -ty), but also found inside
 * ordinary words: "cunt" in Scunthorpe, "lund" in blunder, "shit" in shitake.
 */
const WHOLE_WORD = [
  "shit",
  "cunt",
  "dick",
  "slut",
  "retard",
  "wanker",
  "lund",
  "loda",
  "lodu",
  "gaand",
  "chut",
  "randi",
  "mc",
  "bc",
  "bsdk",
  "mkc",
  "bkl",
  "tmkc",
  "लंड",
  "गांड",
  "चूत",
];
/**
 * Slurs whose squashed form is an ordinary word ("niger" in Nigeria, "niga" in nigaah): matched
 * as whole words, with stretched letters folded to two instead of one.
 */
const EXACT = ["nigger", "niggers", "nigga", "niggas", "niggaz"];
const ENDINGS = ["", "s", "es", "y", "ty", "ing", "er", "ers", "ed", "e", "i", "ii", "iya"];

const LOOK_ALIKE: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
};

/** Folds a word: lower case, look-alike digits (only next to letters), stretched letters. */
export function squash(word: string): string {
  const lower = word.normalize("NFKC").toLowerCase();
  const mapped = /\p{L}/u.test(lower) ? lower.replace(/[013457@$]/g, (c) => LOOK_ALIKE[c]!) : lower;
  // Each run of one letter becomes one letter: "fuuuck" and "fuck" look the same.
  return Array.from(mapped)
    .filter((c, i, all) => c !== all[i - 1])
    .join("");
}

const ANYWHERE_SQUASHED = [...new Set(ANYWHERE.map(squash))];
/** Short ones ("bc", "mc") never take an ending: "mcs" or "bce" are not abuse. */
const WHOLE_WORD_SQUASHED = new Set(
  WHOLE_WORD.flatMap((w) =>
    (Array.from(w).length >= 4 ? ENDINGS : [""]).map((ending) => squash(w + ending)),
  ),
);
const EXACT_FORMS = new Set(EXACT.map(stretchedToTwo));

function stretchedToTwo(word: string): string {
  return word
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(.)\1{2,}/gu, "$1$1");
}
/** Every listed form, for words masked with "*" ("f**k", "b***h"). */
const ALL_FORMS = [...ANYWHERE_SQUASHED, ...WHOLE_WORD_SQUASHED, ...EXACT_FORMS];

/** Letters (any script, with their marks), digits and the look-alike symbols; "*" for masks. */
const WORD = /[\p{L}\p{M}\d@$*]+/gu;

function words(text: string): string[] {
  const found = text.match(WORD) ?? [];
  // Letters spelled out one by one ("f u c k", "f.u.c.k") are also checked joined up.
  const joined: string[] = [];
  let run = "";
  for (const word of found) {
    if (Array.from(word).length === 1) {
      run += word;
    } else {
      if (run.length > 1) joined.push(run);
      run = "";
    }
  }
  if (run.length > 1) joined.push(run);
  return [...found, ...joined];
}

function isAbusive(word: string): boolean {
  if (word.includes("*")) return isMaskedAbuse(word);
  if (EXACT_FORMS.has(stretchedToTwo(word))) return true;
  const squashed = squash(word);
  if (WHOLE_WORD_SQUASHED.has(squashed)) return true;
  return ANYWHERE_SQUASHED.some((bad) => squashed.includes(bad));
}

/** "f**k" → /^f.k$/ after squashing ("**" is one stretched mask), tried against every form. */
function isMaskedAbuse(word: string): boolean {
  const letters = word.replace(/\*/g, "");
  if (Array.from(letters).length < 2 || Array.from(word).length < 3) return false;
  const pattern = squash(word)
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".{1,3}");
  const regex = new RegExp(`^${pattern}$`, "u");
  return ALL_FORMS.some((form) => regex.test(form));
}

const LINK =
  /(?:https?:\/\/|www\.|\b(?:t\.me|wa\.me|bit\.ly)\/|\b(?=[a-z0-9-]*[a-z])[a-z0-9-]{2,}\.(?:com|net|org|in|io|co|xyz|info|biz|me|ly|gg|app|link|site|online|top|club|live|shop|tk|ru|cn)\b)/i;
/** Ten or more digits in a row, allowing spaces, dashes, dots, brackets and a leading +. */
const PHONE = /\+?\d(?:[\s\-.()]*\d){9,}/;
/** The same character 10 times in a row ("!!!!!!!!!!", "🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥", "aaaaaaaaaa"). */
const REPEATED_CHARACTER = /(.)\1{9,}/u;
const REPEATED_WORD_LIMIT = 6;

function repeatsAWord(text: string): boolean {
  let last = "";
  let times = 0;
  for (const word of text.toLowerCase().match(WORD) ?? []) {
    times = word === last ? times + 1 : 1;
    last = word;
    if (times >= REPEATED_WORD_LIMIT) return true;
  }
  return false;
}

const block = (reason: ModerationReason): ModerationResult => ({
  allowed: false,
  reason,
  message: BLOCKED_MESSAGE[reason],
});

/** The local check. `text` is already trimmed and 1–280 characters long. */
export function checkLocally(text: string): ModerationResult {
  if (words(text).some(isAbusive)) return block("abuse");
  if (LINK.test(text)) return block("link");
  if (PHONE.test(text)) return block("phone");
  if (REPEATED_CHARACTER.test(text) || repeatsAWord(text)) return block("repeated");
  return { allowed: true };
}

/**
 * Every check a chat message goes through, in order. Today the local check; the LLM check
 * (§8 M5 step 2, with a 1.5s timeout that fails open to this result) joins it in phase 21.
 */
export async function moderateChat(text: string): Promise<ModerationResult> {
  return checkLocally(text);
}
