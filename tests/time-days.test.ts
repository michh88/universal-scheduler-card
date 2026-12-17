import { describe, expect, it } from "vitest";
import {
  daysToTokens,
  describeDays,
  displaySlotTime,
  displayTime,
  expandDays,
  formatSlotTime,
  nextOccurrence,
  parseSlotTime,
  parseTimeInput,
  resolveMinutes,
} from "../src/core";

describe("parseTimeInput", () => {
  it.each([
    ["7", false, 420],
    ["7", true, 19 * 60],
    ["730", false, 450],
    ["7:30pm", false, 19 * 60 + 30],
    ["1930", false, 19 * 60 + 30],
    ["7p", false, 19 * 60],
    ["12am", false, 0],
    ["12pm", false, 720],
    ["0", false, 0],
    ["25", false, null],
    ["7:75", false, null],
    ["13pm", false, null],
    ["hello", false, null],
    ["", false, null],
  ])("%s (pm=%s) -> %s", (text, pm, expected) => {
    expect(parseTimeInput(text, pm)).toBe(expected);
  });
});

describe("slot times", () => {
  it("round-trips clock and sun times and always writes HH:MM:SS", () => {
    for (const s of ["07:30:00", "00:00:00", "sunset+00:00:00", "sunrise-01:15:00"]) {
      const t = parseSlotTime(s);
      expect(t).not.toBeNull();
      expect(formatSlotTime(t as NonNullable<typeof t>)).toBe(s);
    }
    expect(formatSlotTime({ kind: "clock", minutes: 450 })).toBe("07:30:00");
    expect(parseSlotTime("7:05")).toEqual({ kind: "clock", minutes: 425 });
  });
  it("rejects bad input, including a bare sunrise (the backend rejects it too)", () => {
    for (const s of ["24:00", "7:60", "sunrise", "noon", "sunset+1"])
      expect(parseSlotTime(s)).toBeNull();
  });
  it("resolves sun times with estimates and refuses to leave the day", () => {
    expect(resolveMinutes({ kind: "sun", event: "sunset", offset: -30 })).toBe(17 * 60 + 30);
    expect(resolveMinutes({ kind: "sun", event: "sunrise", offset: -400 })).toBeNull();
  });
  it("displays readable text", () => {
    expect(displayTime(0)).toBe("12:00 am");
    expect(displayTime(19 * 60 + 5)).toBe("7:05 pm");
    expect(displayTime(19 * 60 + 5, true)).toBe("19:05");
    expect(displaySlotTime({ kind: "sun", event: "sunset", offset: 0 })).toBe("Sunset");
    expect(displaySlotTime({ kind: "sun", event: "sunrise", offset: -75 })).toBe(
      "1 h 15 min before sunrise",
    );
  });
});

describe("days", () => {
  it("expands tokens like the backend does", () => {
    expect([...expandDays(["daily"])]).toHaveLength(7);
    expect([...expandDays([])]).toHaveLength(7);
    expect([...expandDays(["workday"])].sort()).toEqual([0, 1, 2, 3, 4]);
    expect([...expandDays(["weekend"])].sort()).toEqual([5, 6]);
    expect([...expandDays(["mon", "wed"])].sort()).toEqual([0, 2]);
  });
  it("writes explicit days or daily, never workday/weekend", () => {
    expect(daysToTokens([0, 1, 2, 3, 4])).toEqual(["mon", "tue", "wed", "thu", "fri"]);
    expect(daysToTokens([0, 1, 2, 3, 4, 5, 6])).toEqual(["daily"]);
    expect(daysToTokens([])).toEqual(["daily"]);
    expect(daysToTokens([6, 5])).toEqual(["sat", "sun"]);
  });
  it("describes common patterns in words and others as a list", () => {
    expect(describeDays(new Set([0, 1, 2, 3, 4, 5, 6]))).toBe("Every day");
    expect(describeDays(new Set([0, 1, 2, 3, 4]))).toBe("Weekdays");
    expect(describeDays(new Set([5, 6]))).toBe("Weekends");
    expect(describeDays(new Set([4, 0, 2]))).toBe("Mon, Wed, Fri");
  });
  it("finds the next occurrence, today only if the time is still ahead", () => {
    const tue10 = new Date(2026, 11, 15, 10, 0); // Tue 15 Dec 2026
    expect(nextOccurrence(tue10, 11 * 60, new Set([1]))?.getDate()).toBe(15);
    expect(nextOccurrence(tue10, 9 * 60, new Set([1]))?.getDate()).toBe(22);
    expect(nextOccurrence(tue10, 10 * 60, new Set([1]))?.getDate()).toBe(22); // exactly now is gone
    expect(nextOccurrence(tue10, 480, new Set([6]))?.getDate()).toBe(20);
    expect(nextOccurrence(tue10, 480, new Set())).toBeNull();
  });
});
