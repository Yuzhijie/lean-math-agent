import { describe, expect, it } from "vitest";
import type { AuditItem, Label } from "@/lib/formalize-audit";
import { agreement, agreementReport, blindCsv, blindGuide, blindItems, blindMarkdown, cohenKappa, faithfulOf, kindOf, parseSecond, type SecondLabel } from "@/lib/formalize-blind";

const item = (key: string, over: Partial<AuditItem> = {}): AuditItem => ({ source: "session", id: `s-${key}`, problem: `problem ${key}`, statement: `: stmt_${key}`, outcome: "proved", strategy: "order", key, ...over });
const label = (key: string, verdict: Label["verdict"], note?: string): [string, Label] => [key, { key, verdict, ...(note ? { note } : {}) }];
const K = (n: number) => n.toString(16).padStart(12, "0");

describe("the second reader's package", () => {
  const items = [
    item(K(3)),
    item(K(1), { outcome: "rejected" }),
    item(K(2), { statement: undefined }), // nothing to read
    item(K(4)), // not judged by the first reader
    item(K(5), { source: "minif2f", problem: "", official: "theorem t : 1 = 1", compared: "different" }),
    item(K(6), { source: "minif2f", problem: "" }), // nothing to compare with
    item(K(3)), // the same statement twice
  ];
  const labels = new Map([label(K(1), "K", "拒绝得对"), label(K(2), "K"), label(K(3), "E", "图是手工编码的"), label(K(5), "F"), label(K(6), "F")]);
  const blind = blindItems(items, labels);

  it("holds every judged statement once, in key order", () => {
    expect(blind.map((b) => [b.no, b.key, b.ofKind])).toEqual([
      [1, K(1), "problem"],
      [2, K(3), "problem"],
      [3, K(5), "official"],
    ]);
  });

  it("shows the problem and the statement and nothing of the first reading", () => {
    const md = blindMarkdown(blind);
    expect(md).toContain("problem " + K(3));
    expect(md).toContain(": stmt_" + K(3));
    expect(md).toContain("theorem t : 1 = 1");
    for (const hidden of ["拒绝得对", "图是手工编码的", "proved", "rejected", "order", "session", "s-" + K(1), "different"]) expect(md).not.toContain(hidden);
    const csv = blindCsv(blind);
    expect(csv.replace(/^﻿/, "").split("\n").slice(0, 2)).toEqual(["no,key,verdict,note", `001,${K(1)},,`]);
    expect(blindGuide(3)).toContain("| E |");
    expect(blindGuide(3)).not.toContain("| K |");
  });

  it("reads the sheet back", () => {
    const sheet = `﻿no,key,verdict,note\r\n001,${K(1)},h,"少了条件, ""n > 0"""\r\n002,${K(3)},,\r\n003,${K(5)},Q,\r\n003,${K(1)},F,\r\n`;
    const r = parseSecond(sheet);
    expect([...r.labels.values()]).toEqual([{ key: K(1), verdict: "H", note: '少了条件, "n > 0"' }]);
    expect(r.blank).toBe(1);
    expect(r.problems).toHaveLength(2);
    expect(() => parseSecond("a,b\n1,2\n")).toThrow(/key/);
  });
});

describe("agreement of the two readings", () => {
  it("maps verdicts to what is compared", () => {
    expect([faithfulOf("F"), faithfulOf("R"), faithfulOf("K"), faithfulOf("E"), faithfulOf("N"), faithfulOf("U")]).toEqual([true, true, false, false, undefined, undefined]);
    expect([kindOf("F"), kindOf("R"), kindOf("E"), kindOf("B"), kindOf("A"), kindOf("X"), kindOf("K"), kindOf("N")]).toEqual(["faithful", "faithful", "hollow", "hollow", "deviates", "wrong", undefined, undefined]);
  });

  it("computes Cohen's κ", () => {
    expect(cohenKappa([])).toBeUndefined();
    expect(cohenKappa([["a", "a"], ["a", "a"]])).toBeUndefined();
    expect(cohenKappa([["a", "a"], ["b", "b"]])).toBeCloseTo(1);
    // 20 yes/yes, 5 yes/no, 10 no/yes, 15 no/no: po = 0.7, pe = 0.5
    const pairs: [string, string][] = [...Array(20).fill(["y", "y"]), ...Array(5).fill(["y", "n"]), ...Array(10).fill(["n", "y"]), ...Array(15).fill(["n", "n"])];
    expect(cohenKappa(pairs)).toBeCloseTo(0.4);
  });

  it("compares item by item", () => {
    const items = blindItems([1, 2, 3, 4, 5, 6, 7].map((n) => item(K(n))), new Map([label(K(1), "F"), label(K(2), "F"), label(K(3), "E", "图"), label(K(4), "K"), label(K(5), "R"), label(K(6), "N"), label(K(7), "B")]));
    const second = new Map<string, SecondLabel>(
      (
        [
          [K(1), "F"],
          [K(2), "A"],
          [K(3), "B"],
          [K(4), "H"],
          [K(5), "F"],
          [K(6), "F"],
          // K(7) left blank
        ] as const
      ).map(([key, verdict]) => [key, { key, verdict, ...(key === K(2) ? { note: "多了假设" } : {}) }]),
    );
    const first = new Map([label(K(1), "F"), label(K(2), "F"), label(K(3), "E", "图"), label(K(4), "K"), label(K(5), "R"), label(K(6), "N"), label(K(7), "B")]);
    const a = agreement(items, first, second);
    expect(a.items).toBe(7);
    expect(a.read).toBe(6);
    expect(a.undecided).toBe(1);
    expect(a.faithful).toMatchObject({ n: 5, agree: 4, table: { both: 2, firstOnly: 1, secondOnly: 0, neither: 2 } });
    // kinds: F/F, F/deviates, hollow/hollow, R(faithful)/F — the K item has no kind
    expect(a.kind).toMatchObject({ n: 4, agree: 3 });
    expect(a.disagreements).toEqual([{ no: 2, key: K(2), first: "F", second: "A", secondNote: "多了假设", onFaithful: true }]);
    const report = agreementReport(a, { date: "2026-12-07", first: "Claude", second: "乙", blank: 1 });
    expect(report).toContain("| 忠实 / 不忠实 | 5 | 4（80%） |");
    expect(report).toContain("多了假设");
  });
});
