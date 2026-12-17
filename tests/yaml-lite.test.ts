import { describe, expect, it } from "vitest";
import { parseYamlLite, stringifyYamlLite } from "../src/ui/yaml-lite";

describe("yaml-lite", () => {
  it("reads numbers, booleans, text, lists and objects", () => {
    const r = parseYamlLite(
      "tilt_position: 40\nflash: true\nmessage: hello there\nrgb_color: [255, 0, 0]\nx: {\"a\": 1}\nq: 'it is'\n# comment\n",
    );
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({
      tilt_position: 40,
      flash: true,
      message: "hello there",
      rgb_color: [255, 0, 0],
      x: { a: 1 },
      q: "it is",
    });
    expect(r.message).toBe("Looks valid · 6 settings");
  });
  it("is fine with nothing", () =>
    expect(parseYamlLite("")).toMatchObject({ ok: true, message: "No extra settings" }));
  it("explains what is wrong and where", () => {
    expect(parseYamlLite("a: 1\nthis is wrong")).toMatchObject({
      ok: false,
      message: expect.stringContaining("Line 2"),
    });
    expect(parseYamlLite("a:\n  b: 1")).toMatchObject({ ok: false });
    expect(parseYamlLite("a:")).toMatchObject({
      ok: false,
      message: expect.stringContaining("needs a value"),
    });
  });
  it("writes back what it can read", () => {
    const data = { n: 5, s: "hello", numeric_text: "42", list: [1, 2], b: false };
    expect(parseYamlLite(stringifyYamlLite(data)).data).toEqual(data);
  });
});
