/**
 * A deliberately small reader for "key: value" lines, used by the Custom action page.
 * Values may be numbers, true/false, quoted text, plain text, or one-line lists and objects
 * (for example `rgb_color: [255, 0, 0]`). Nested indentation is not supported; that is said plainly.
 */
export interface YamlResult {
  ok: boolean;
  data: Record<string, unknown>;
  message: string;
}

export function parseYamlLite(text: string): YamlResult {
  const data: Record<string, unknown> = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) {
      return {
        ok: false,
        data: {},
        message: `Line ${i + 1}: indented lines are not supported. Write lists and objects on one line, like rgb_color: [255, 0, 0].`,
      };
    }
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!m)
      return { ok: false, data: {}, message: `Line ${i + 1} should look like “name: value”.` };
    const key = m[1] as string;
    const raw = (m[2] ?? "").trim();
    if (raw === "")
      return { ok: false, data: {}, message: `Line ${i + 1}: “${key}” needs a value.` };
    data[key] = parseValue(raw);
  }
  const n = Object.keys(data).length;
  return {
    ok: true,
    data,
    message:
      n === 0 ? "No extra settings" : `Looks valid · ${n} ${n === 1 ? "setting" : "settings"}`,
  };
}

function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
    return raw;
  }
}

export function stringifyYamlLite(data: Record<string, unknown>): string {
  return Object.entries(data)
    .map(([k, v]) => {
      if (typeof v === "string") {
        let needsQuotes = v === "" || /^\s|\s$/.test(v);
        try {
          JSON.parse(v);
          needsQuotes = true;
        } catch {
          // plain text is fine as it is
        }
        return `${k}: ${needsQuotes ? JSON.stringify(v) : v}`;
      }
      return `${k}: ${JSON.stringify(v)}`;
    })
    .join("\n");
}
