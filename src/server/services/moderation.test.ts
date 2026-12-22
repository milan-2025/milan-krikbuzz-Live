import { describe, expect, it } from "vitest";
import { checkLocally, squash } from "./moderation";

const reasonOf = (text: string) => {
  const result = checkLocally(text);
  return result.allowed ? null : result.reason;
};

describe("checkLocally (§8 M5 local moderation)", () => {
  it("lets ordinary cricket chat through", () => {
    for (const text of [
      "What a shot! 🔥",
      "SIXXXX!! Chhakka maar diya 🏏",
      "Kya chakka hai yaar",
      "That was a blunder by the keeper",
      "Scunthorpe fans in the house",
      "class hit, pure timing",
      "Need 30 off 10 balls, RRR 18.00",
      "145/3 after 18.2 overs",
      "Over 19: 1 0 4 6 1 0",
      "bowled him! stumps everywhere",
      "Nigeria and Niger cricket teams are growing",
      "uski nigaahein ball pe thi",
      "Gandhinagar se dekh raha hoon",
      "बहुत बढ़िया शॉट!",
      "👏 👏 👏",
      "is it live?",
      "come on boys!!!",
      "mcs and bce are just letters",
    ]) {
      expect([text, reasonOf(text)]).toEqual([text, null]);
    }
  });

  it("blocks English abuse, also stretched, in capitals or with look-alike digits", () => {
    for (const text of [
      "fuck this bowler",
      "FUUUUCK",
      "what a bitch",
      "you asshole",
      "sh1t shot",
      "this is bullshit",
      "shitty umpire",
      "you dick",
    ]) {
      expect([text, reasonOf(text)]).toEqual([text, "abuse"]);
    }
  });

  it("blocks Hinglish and Devanagari abuse", () => {
    for (const text of [
      "madarchod umpire",
      "Behenchod kya kar raha hai",
      "chutiya hai ye",
      "bhosdike",
      "gaand mein dum nahi",
      "abe lund",
      "bc kya shot tha",
      "MC out ho gaya",
      "चूतिया कप्तान",
      "मादरचोद",
      "हरामी",
    ]) {
      expect([text, reasonOf(text)]).toEqual([text, "abuse"]);
    }
  });

  it("blocks abuse spelled out letter by letter or masked with *", () => {
    for (const text of ["f u c k", "f.u.c.k off", "f**k", "b***h", "sh*t"]) {
      expect([text, reasonOf(text)]).toEqual([text, "abuse"]);
    }
  });

  it("blocks racist slurs, also stretched", () => {
    expect(reasonOf("nigga")).toBe("abuse");
    expect(reasonOf("niggggger")).toBe("abuse");
  });

  it("blocks links", () => {
    for (const text of [
      "free tips at https://example.com",
      "www.example.com",
      "join t.me/somechannel",
      "visit cricketbets.xyz now",
      "bit.ly/abc",
    ]) {
      expect([text, reasonOf(text)]).toEqual([text, "link"]);
    }
  });

  it("blocks phone numbers", () => {
    for (const text of ["call 9876543210", "+91 98765 43210", "whatsapp 987-654-3210"]) {
      expect([text, reasonOf(text)]).toEqual([text, "phone"]);
    }
  });

  it("blocks repeated characters and repeated words", () => {
    expect(reasonOf("aaaaaaaaaaaaaa")).toBe("repeated");
    expect(reasonOf("!!!!!!!!!!")).toBe("repeated");
    expect(reasonOf("🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥")).toBe("repeated");
    expect(reasonOf("out out out out out out")).toBe("repeated");
    // Nine in a row and five repeats are still fine.
    expect(reasonOf("!!!!!!!!!")).toBeNull();
    expect(reasonOf("out out out out out")).toBeNull();
  });

  it("explains a block in plain words", () => {
    expect(checkLocally("fuck")).toEqual({
      allowed: false,
      reason: "abuse",
      message: "That message wasn't allowed. Please keep it friendly 🙏",
    });
  });
});

describe("squash", () => {
  it("folds case, stretched letters and look-alike digits", () => {
    expect(squash("FUUUCK")).toBe("fuck");
    expect(squash("sh1t")).toBe("shit");
    expect(squash("2024")).toBe("2024");
  });
});
