import { describe, expect, it } from "vitest";
import {
  BALLS_PER_INNINGS,
  deliveryLabel,
  formatOvers,
  fromHumanOver,
  isLegalDelivery,
  isOverComplete,
  runRate,
  toHumanOver,
} from "./overs";

describe("isLegalDelivery", () => {
  it("counts normal balls, byes and leg-byes", () => {
    expect(isLegalDelivery(null)).toBe(true);
    expect(isLegalDelivery("bye")).toBe(true);
    expect(isLegalDelivery("legbye")).toBe(true);
  });

  it("does not count wides and no-balls", () => {
    expect(isLegalDelivery("wide")).toBe(false);
    expect(isLegalDelivery("noball")).toBe(false);
  });
});

describe("human over numbers", () => {
  it("API over 5 is shown as Over 6, and back", () => {
    expect(toHumanOver(5)).toBe(6);
    expect(fromHumanOver(6)).toBe(5);
    expect(toHumanOver(0)).toBe(1);
    expect(fromHumanOver(toHumanOver(19))).toBe(19);
  });
});

describe("formatOvers", () => {
  it.each([
    [0, "0.0"],
    [1, "0.1"],
    [5, "0.5"],
    [6, "1.0"],
    [76, "12.4"],
    [BALLS_PER_INNINGS, "20.0"],
  ])("%i legal balls → %s", (balls, expected) => {
    expect(formatOvers(balls)).toBe(expected);
  });
});

describe("deliveryLabel", () => {
  it("shows over.ball for a legal delivery", () => {
    expect(deliveryLabel(12, 4, true)).toBe("12.4");
  });

  it("shows the ball still to come for a wide or no-ball", () => {
    expect(deliveryLabel(12, 3, false)).toBe("12.4");
    expect(deliveryLabel(0, 0, false)).toBe("0.1");
  });
});

describe("runRate", () => {
  it("is runs per over to 2 decimals", () => {
    expect(runRate(104, 76)).toBe(8.21);
    expect(runRate(6, 6)).toBe(6);
    expect(runRate(10, 4)).toBe(15);
    expect(runRate(1, 3)).toBe(2);
    expect(runRate(7, 9)).toBe(4.67);
  });

  it("is 0 before the first legal ball", () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(5, 0)).toBe(0);
  });
});

describe("isOverComplete", () => {
  it("is complete after the 6th legal ball", () => {
    expect(isOverComplete(5)).toBe(false);
    expect(isOverComplete(6)).toBe(true);
  });
});
