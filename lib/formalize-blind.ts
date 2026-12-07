/**
 * A second reading of the formalization audit (`npm run formalize:blind`). The audit's verdicts
 * (lib/formalize-audit.ts) were all given by one reader; a judgement nobody else has made cannot
 * be reported as a finding. This module makes the package a second reader works from — every
 * statement the first reader gave a verdict on, with the problem it formalizes and nothing else:
 * no verdict, no note, no outcome (proved / rejected), no route, no source — and, when the second
 * reader's sheet comes back, compares the two readings.
 *
 * What is compared: a rejection is a fact about the run, not a reading, so the second reader never
 * gives K or R — they judge the statement against the problem, and the first reader's K counts as
 * "not faithful", R as "faithful". Two figures: faithful or not (every item both judged), and the
 * kind (faithful / hollow / deviates / wrong) over the items where both gave a kind. Agreement as
 * the share that agree and as Cohen's κ. Items either reader marked N or U are left out and counted.
 *
 * Held-out discipline: the items come from the audit's own lists, which hold `dev` rows only.
 * Pure: items and labels in, texts out.
 */
import { VERDICTS, type AuditItem, type Label, type Verdict } from "./formalize-audit";

/** The verdicts a second reader may give (K and R are about the run, not the statement). */
export const BLIND_VERDICTS = ["F", "E", "B", "S", "W", "A", "H", "D", "X", "N", "U"] as const satisfies readonly Verdict[];
export type BlindVerdict = (typeof BLIND_VERDICTS)[number];

export interface BlindItem {
  no: number;
  key: string;
  /** What the statement formalizes: the problem as typed, or — miniF2F — the official Lean statement. */
  of: string;
  ofKind: "problem" | "official";
  statement: string;
}

/**
 * The items of the package: every item with a statement and something to compare it with that the
 * first reader gave a verdict on, once per key, in the order of the keys (a hash: the order says
 * nothing about where an item comes from or what became of it).
 */
export function blindItems(items: readonly AuditItem[], labels: ReadonlyMap<string, Label>): BlindItem[] {
  const seen = new Set<string>();
  const out: Omit<BlindItem, "no">[] = [];
  for (const it of items) {
    if (!it.statement || !labels.has(it.key) || seen.has(it.key)) continue;
    const of = it.source === "minif2f" ? (it.official ?? "") : it.problem;
    if (!of.trim()) continue;
    seen.add(it.key);
    out.push({ key: it.key, of, ofKind: it.source === "minif2f" ? "official" : "problem", statement: it.statement });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key)).map((x, i) => ({ no: i + 1, ...x }));
}

const pad = (n: number) => String(n).padStart(3, "0");

/** The reading sheet: one section per item. */
export function blindMarkdown(items: readonly BlindItem[]): string {
  const lines = [
    "# 形式化忠实度：第二读者的阅读材料",
    "",
    `共 ${items.length} 条。每条给出题目（或官方陈述）和程序写出的 Lean 陈述。请先读《标注说明》（GUIDE.md），再在 labels.csv 里按编号填写判断。`,
    "",
  ];
  for (const it of items) {
    lines.push(`## ${pad(it.no)} · \`${it.key}\``, "");
    if (it.ofKind === "official") lines.push("**对照的官方陈述（miniF2F）**", "", "```lean", it.of, "```", "");
    else lines.push("**题目**", "", it.of, "");
    lines.push("**Lean 陈述**", "", "```lean", it.statement, "```", "");
  }
  return lines.join("\n");
}

const csvCell = (t: string) => (/[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);

/** The sheet to fill in: number, key, an empty verdict and note. With a BOM so a spreadsheet opens it as UTF-8. */
export function blindCsv(items: readonly BlindItem[]): string {
  return `﻿no,key,verdict,note\n${items.map((it) => [pad(it.no), it.key, "", ""].map(csvCell).join(",")).join("\n")}\n`;
}

/** The guide for the second reader, from the verdicts' own definitions. */
export function blindGuide(count: number): string {
  const row = (v: BlindVerdict) => `| ${v} | ${VERDICTS[v].zh} |`;
  return [
    "# 标注说明（第二读者）",
    "",
    "## 要判断什么",
    "",
    `ITEMS.md 里有 ${count} 条。每条是一道题和程序为它写的 Lean 4 陈述。请判断：**这条陈述说的是不是这道题？** 只看陈述本身——它有没有被证明、是否通过了程序的检查，材料里都没有给，也不需要考虑。`,
    "",
    "带“对照的官方陈述”的条目没有自然语言题面：请判断程序写的陈述与官方陈述说的是不是同一件事。",
    "",
    "## 怎么填",
    "",
    "在 labels.csv 的 `verdict` 一栏填一个字母，`note` 一栏用一句话写理由（判为 F 可以不写）。请独立判断，不要与第一读者讨论具体条目；拿不准时填 U 并写明卡在哪里。",
    "",
    "| 字母 | 含义 |",
    "| --- | --- |",
    ...BLIND_VERDICTS.map(row),
    "",
    "## 几条容易混的界线",
    "",
    "- **F 与 E**：题目带图或选项，陈述把图里的数据、坐标或选项内容直接写成了已知，填 E——陈述没有说错，但“读图”这一步不在 Lean 里。题目本身用文字给全了数据，填 F。",
    "- **F 与 B**：陈述里出现了题目没有给、要靠解题才能得到的中间量（例如先算出的某个长度、某个化简后的式子）并把它当作已知，填 B。题目问“求 x”，陈述写“x = 答案”，这是 F：答案写进结论是正常做法。",
    "- **S / W / A**：陈述为真但与题目不等价。结论更强填 S，结论更弱或只证了一部分填 W，多加了题目没有的假设或缩小了范围填 A。为了在 Lean 里表述而加的显然条件（分母不为零、题目默认的正数）不算 A。",
    "- **H / D / X**：陈述是错的。漏了题目的条件填 H，某个概念的定义写错填 D（例如把“在外接圆上”写成“到三个顶点等距”），陈述与答案矛盾或本身为假填 X。",
    "- **不失一般性的坐标**：把一个由题目数据确定到全等的图形放进具体坐标（例如 A = (0, 0)、B = (b, 0)），算忠实。",
    "- **N**：题目本身缺内容（例如提到图但没有图），无法判断陈述，填 N。",
    "",
    "## 交回",
    "",
    "只需交回填好的 labels.csv。请不要改动 `no` 和 `key` 两栏。",
    "",
  ].join("\n");
}

// ── the second reading, back ─────────────────────────────────────────────────────────────────

export interface SecondLabel {
  key: string;
  verdict: BlindVerdict;
  note?: string;
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** The filled-in sheet: the rows with a verdict; `problems` lists what could not be read (an unknown letter, a key twice). */
export function parseSecond(text: string): { labels: Map<string, SecondLabel>; blank: number; problems: string[] } {
  const rows = csvRows(text);
  const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (name: string) => head.indexOf(name);
  const [k, v, n] = [col("key"), col("verdict"), col("note")];
  if (k < 0 || v < 0) throw new Error("the sheet needs the columns `key` and `verdict`");
  const labels = new Map<string, SecondLabel>();
  const problems: string[] = [];
  let blank = 0;
  for (const r of rows.slice(1)) {
    const key = (r[k] ?? "").trim();
    const verdict = (r[v] ?? "").trim().toUpperCase();
    if (!verdict) {
      blank++;
      continue;
    }
    if (!(BLIND_VERDICTS as readonly string[]).includes(verdict)) {
      problems.push(`${key}: "${verdict}" is not one of ${BLIND_VERDICTS.join(" ")}`);
      continue;
    }
    if (labels.has(key)) {
      problems.push(`${key}: occurs twice`);
      continue;
    }
    const note = n >= 0 ? (r[n] ?? "").trim() : "";
    labels.set(key, { key, verdict: verdict as BlindVerdict, ...(note ? { note } : {}) });
  }
  return { labels, blank, problems };
}

export type Kind = "faithful" | "hollow" | "deviates" | "wrong";

/** The kind a verdict stands for in the comparison; undefined = no judgement of the statement (N, U) or only "not faithful" (K). */
export function kindOf(v: Verdict): Kind | undefined {
  if (v === "R") return "faithful";
  const g = VERDICTS[v].group;
  return g === "faithful" || g === "hollow" || g === "deviates" || g === "wrong" ? g : undefined;
}

/** Faithful or not; undefined for N and U. */
export function faithfulOf(v: Verdict): boolean | undefined {
  if (v === "N" || v === "U") return undefined;
  if (v === "K") return false;
  return kindOf(v) === "faithful";
}

/** Cohen's κ of two readings given as pairs of categories; undefined when chance agreement is 1 (both readers used one category). */
export function cohenKappa<T>(pairs: readonly (readonly [T, T])[]): number | undefined {
  const n = pairs.length;
  if (!n) return undefined;
  const a = new Map<T, number>();
  const b = new Map<T, number>();
  let same = 0;
  for (const [x, y] of pairs) {
    a.set(x, (a.get(x) ?? 0) + 1);
    b.set(y, (b.get(y) ?? 0) + 1);
    if (x === y) same++;
  }
  let chance = 0;
  for (const [c, na] of a) chance += (na / n) * ((b.get(c) ?? 0) / n);
  if (chance >= 1) return undefined;
  return (same / n - chance) / (1 - chance);
}

export interface Agreement {
  /** Items in the package · of them with a verdict from the second reader. */
  items: number;
  read: number;
  /** Left out: either reader said N or U. */
  undecided: number;
  faithful: { n: number; agree: number; kappa?: number; table: { both: number; firstOnly: number; secondOnly: number; neither: number } };
  kind: { n: number; agree: number; kappa?: number };
  disagreements: { no: number; key: string; first: Verdict; second: BlindVerdict; firstNote?: string; secondNote?: string; onFaithful: boolean }[];
}

export function agreement(items: readonly BlindItem[], first: ReadonlyMap<string, Label>, second: ReadonlyMap<string, SecondLabel>): Agreement {
  const faithful: [boolean, boolean][] = [];
  const kinds: [Kind, Kind][] = [];
  const disagreements: Agreement["disagreements"] = [];
  let read = 0;
  let undecided = 0;
  for (const it of items) {
    const f = first.get(it.key);
    const s = second.get(it.key);
    if (!f || !s) continue;
    read++;
    const [ff, sf] = [faithfulOf(f.verdict), faithfulOf(s.verdict)];
    if (ff === undefined || sf === undefined) {
      undecided++;
      continue;
    }
    faithful.push([ff, sf]);
    const [fk, sk] = [kindOf(f.verdict), kindOf(s.verdict)];
    if (fk && sk) kinds.push([fk, sk]);
    if (ff !== sf || (fk && sk && fk !== sk)) {
      disagreements.push({ no: it.no, key: it.key, first: f.verdict, second: s.verdict, ...(f.note ? { firstNote: f.note } : {}), ...(s.note ? { secondNote: s.note } : {}), onFaithful: ff !== sf });
    }
  }
  const count = (x: boolean, y: boolean) => faithful.filter(([a, b]) => a === x && b === y).length;
  const fk = cohenKappa(faithful);
  const kk = cohenKappa(kinds);
  return {
    items: items.length,
    read,
    undecided,
    faithful: {
      n: faithful.length,
      agree: faithful.filter(([a, b]) => a === b).length,
      ...(fk !== undefined ? { kappa: fk } : {}),
      table: { both: count(true, true), firstOnly: count(true, false), secondOnly: count(false, true), neither: count(false, false) },
    },
    kind: { n: kinds.length, agree: kinds.filter(([a, b]) => a === b).length, ...(kk !== undefined ? { kappa: kk } : {}) },
    disagreements,
  };
}

const pct = (a: number, n: number) => (n ? `${Math.round((100 * a) / n)}%` : "—");
const kappaText = (k: number | undefined) => (k === undefined ? "—（两位读者都只用了一个类别，κ 无定义）" : k.toFixed(2));

/** The comparison as a report (Chinese, like the audit's). */
export function agreementReport(a: Agreement, meta: { date: string; first?: string; second?: string; blank?: number; problems?: string[] }): string {
  const lines = [
    "# 形式化忠实度：两位读者的一致性",
    "",
    `生成于 ${meta.date}。第一读者：${meta.first ?? "—"}；第二读者：${meta.second ?? "—"}。`,
    "",
    `材料共 ${a.items} 条，第二读者给出判断的 ${a.read} 条${meta.blank ? `（${meta.blank} 条留空）` : ""}；其中 ${a.undecided} 条有一方填了 N 或 U，不计入下面的比较。`,
    "",
    "| 比较 | 条数 | 一致 | Cohen κ |",
    "| --- | --- | --- | --- |",
    `| 忠实 / 不忠实 | ${a.faithful.n} | ${a.faithful.agree}（${pct(a.faithful.agree, a.faithful.n)}） | ${kappaText(a.faithful.kappa)} |`,
    `| 类别（忠实 / 空心 / 有偏差 / 错） | ${a.kind.n} | ${a.kind.agree}（${pct(a.kind.agree, a.kind.n)}） | ${kappaText(a.kind.kappa)} |`,
    "",
    "| | 第二读者：忠实 | 第二读者：不忠实 |",
    "| --- | --- | --- |",
    `| 第一读者：忠实 | ${a.faithful.table.both} | ${a.faithful.table.firstOnly} |`,
    `| 第一读者：不忠实 | ${a.faithful.table.secondOnly} | ${a.faithful.table.neither} |`,
    "",
    "第一读者的 K（拒绝得对）按“不忠实”、R（错拒）按“忠实”计；第二读者不知道哪些陈述被拒绝过。",
    "",
  ];
  if (meta.problems?.length) lines.push("## 表格里没能读出的行", "", ...meta.problems.map((p) => `- ${p}`), "");
  lines.push(`## 不一致的条目（${a.disagreements.length}）`, "");
  if (!a.disagreements.length) lines.push("没有。", "");
  else {
    lines.push("| 编号 | key | 第一读者 | 第二读者 | 分歧在 | 第一读者的理由 | 第二读者的理由 |", "| --- | --- | --- | --- | --- | --- | --- |");
    const cell = (t: string | undefined) => (t ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");
    for (const d of a.disagreements) lines.push(`| ${pad(d.no)} | \`${d.key}\` | ${d.first} | ${d.second} | ${d.onFaithful ? "是否忠实" : "类别"} | ${cell(d.firstNote)} | ${cell(d.secondNote)} |`);
    lines.push("");
  }
  return lines.join("\n");
}
