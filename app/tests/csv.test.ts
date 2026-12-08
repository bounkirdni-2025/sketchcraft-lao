import { describe, expect, it, vi } from "vitest";

// plugins.tsx reaches the engine module, which asks `window` whether it runs inside Tauri when it loads
vi.stubGlobal("window", {});
const { csvCell, tableTsv } = await import("../src/plugins");

describe("csvCell (the plugin result table as CSV)", () => {
  it("leaves plain text and numbers alone", () => {
    expect(csvCell("hello")).toBe("hello");
    expect(csvCell(3.5)).toBe("3.5");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("-5")).toBe("-5");
    expect(csvCell("3.5")).toBe("3.5");
    expect(csvCell("1e5")).toBe("1e5");
  });
  it("quotes cells with commas, quotes and line breaks", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("a\r\nb")).toBe('"a\r\nb"');
  });
  it("defuses a text cell that a spreadsheet would run as a formula", () => {
    expect(csvCell("+1+2")).toBe("'+1+2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-1+cmd")).toBe("'-1+cmd");
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("\rx")).toBe(`"'\rx"`);
  });
  it("turns missing values into empty cells", () => {
    expect(csvCell(undefined as unknown as string)).toBe("");
    expect(csvCell(null as unknown as string)).toBe("");
  });
});

describe("tableCsv (a result table saved as a file)", async () => {
  const { tableCsv } = await import("../src/plugins");
  it("has a header row, quotes cells with commas, keeps units in the header and starts with a byte order mark for Excel", () => {
    const csv = tableCsv({ columns: ["Tag", "Area (m²)", "Notes"], rows: [["Walls, north", "96.88", ""], ["Rug", "3.00", 'say "hi"']] });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe('Tag,Area (m²),Notes\n"Walls, north",96.88,\nRug,3.00,"say ""hi"""\n');
  });
});

describe("tableTsv (Copy table)", () => {
  it("guards formula cells the way Save CSV does and keeps numbers", () => {
    const t = { columns: ["Name", "Qty"], rows: [["=1+1", "+SUM(1)"], ["@x", -2], ["-5", 7], ["=HYPERLINK(\"http://x\",\"y\")", "\t=1+1"]] };
    expect(tableTsv(t).split("\n")).toEqual(["Name\tQty", "'=1+1\t'+SUM(1)", "'@x\t-2", "-5\t7", "'=HYPERLINK(\"http://x\",\"y\")\t' =1+1"]);
  });
});
