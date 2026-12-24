/**
 * Same-type generation (同类创编): new original questions of the same
 * kind as a template — a category, a few selected questions, or a style
 * template.
 *
 * One model call writes ~1.5× the requested number of candidates from the
 * template's profile and a few exemplars. Every candidate is then checked:
 *   format   — programmatic (type, options, answer shape, length)
 *   answer   — an independent re-solve (the solver never sees the proposed
 *              answers) plus programmatic arithmetic where it applies
 *   novelty  — not too close to any bank question or earlier candidate
 *   fit      — a model judge scores fit with the profile (1–5, ≥ 3 passes)
 *   figure   — when the template has figures: each question comes with a
 *              figure spec the program draws in the template's style
 *              (lib/figure/visual.ts); the re-solve and the judge see an
 *              exact description of the drawn figure; a model-drawn SVG
 *              (fallback) is re-read by the vision model
 * Candidates are stored as a Generation; the user adopts the ones they want.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { chatJson } from "../llm/client";
import { lt } from "../llm/output-locale";
import { bareArithmetic, verifyAnswer } from "../llm/answer-verifier";
import { baseSolveEffort, escalates, type SolveEffort } from "../generation-effort";
import type { GeneratedProblem } from "../types";
import { describeItem, detectLanguage, getProfile, inBankLanguage, LETTERS, pickExemplars, styleProfile, typeName, usesFigure, deriveProfile } from "./profile";
import { categoryMembers, itemsHash } from "./query";
import { relaxationNote, selectTemplateItems } from "./select";
import { StemIndex, TOO_CLOSE } from "./similarity";
import { generationStats, logGeneration, measured, type StageClock } from "../generation-stats";
import { addItems, BankError, getBank, getCategory, getGeneration, getItem, listCategories, listItems, putGeneration } from "./store";
import { QUESTION_TYPES, type Candidate, type Check, type Generation, type Item, type QuestionType, type TemplateProfile, type TemplateRef } from "./types";
import { vocabFor } from "./vocab";
import { buildVisual, DEFAULT_STYLE, SOLID_KINDS, specNodes, VISUAL_GUIDE, visualSpecSchema, type FigureStyle } from "../figure/visual";
import { loadSharp } from "./import/images";
import { saveAsset } from "./store";
import { hasTemplateImages, readTemplateVisuals, type TemplateVisuals } from "./template-visual";
import type { CandidateFigure } from "./types";
import { tablesIn, withoutTables, type ParsedTable } from "../markdown-table";
import { allStarAngles, type StarSpec } from "../figure/star";
import { svgOverlaps } from "../figure/svg-overlap";
import { outsideSides, rowShape, type TileRowSpec } from "../figure/tiles";
import { orderingCheck } from "./ordering-check";
import { bareEquation, choiceIssue, equationIssue, plausibilityIssue, solveBareEquation, uniquenessIssue, type SanityIssue } from "../problem-sanity";
import { isOneLine, mirrorChoiceAnswer, reflectionAnswer, type ReflectionSpec } from "../figure/reflection";

const MAX_COUNT = 10;
/** Writing rounds per generation: the first, plus extra ones while fewer than the requested number pass. */
const MAX_ROUNDS = 3;
const EXEMPLARS = 5;
const JUDGE_PASS = 3;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const newId = () => randomUUID().replace(/-/g, "").slice(0, 20);

// ── Template resolution ─────────────────────────────────────────────

export async function resolveTemplate(
  owner: string,
  bankId: string,
  ref: TemplateRef,
): Promise<{ label: string; profile: TemplateProfile; exemplars: Item[]; note?: string; matched?: number }> {
  const bank = getBank(owner, bankId);
  if (ref.selection) {
    // Level / difficulty / topic from the problem generator: matching bank questions are the template.
    const sel = ref.selection;
    const categories = listCategories(owner, bankId);
    if (sel.category_id) getCategory(owner, bankId, sel.category_id);
    const selected = selectTemplateItems(listItems(owner, bankId), categories, sel);
    const { relaxed, label } = selected;
    let items = selected.items;
    if (!items.length) {
      throw new BankError(lt(`题库中没有“${label}”的题目，请换一个主题或使用内置出题`, `The bank has no questions for "${label}"; choose another topic or use built-in generation`), 404);
    }
    // One of the matching questions as a template of its own (the generator runs one generation per question).
    if (ref.item_ids?.length) {
      const wanted = new Set(ref.item_ids);
      items = items.filter((it) => wanted.has(it.id));
      if (!items.length) throw new BankError(lt("所选模板题不在匹配的题目中", "the chosen template question is not among the matching questions"), 400);
    }
    const body = await deriveProfile(items, { vocab: vocabFor(bank), model: bank.allow_model, bank });
    // New questions target what was chosen, even when the templates had to be widened.
    const profile: TemplateProfile = {
      ...body,
      grade: sel.grade ?? body.grade,
      difficulty_range: sel.difficulty ? [sel.difficulty, sel.difficulty] : body.difficulty_range,
      items_hash: itemsHash(items),
      computed_at: Date.now(),
    };
    return { label, profile, exemplars: pickExemplars(items, EXEMPLARS), note: relaxationNote(sel, relaxed, selected.items.length), matched: items.length };
  }
  if (ref.category_id) {
    const category = getCategory(owner, bankId, ref.category_id);
    const profile = await getProfile(owner, bankId, category.id);
    if (category.kind === "style") return { label: category.name, profile, exemplars: [] };
    const members = categoryMembers(listItems(owner, bankId), listCategories(owner, bankId), category);
    const byId = new Map(members.map((m) => [m.id, m]));
    const cached = profile.exemplar_ids.map((id) => byId.get(id)).filter((x): x is Item => !!x);
    const exemplars = cached.length >= Math.min(EXEMPLARS, members.length) ? cached.slice(0, EXEMPLARS) : pickExemplars(members, EXEMPLARS);
    return { label: category.name, profile, exemplars };
  }
  if (ref.item_ids?.length) {
    const ids = [...new Set(ref.item_ids)];
    if (ids.length > 10) throw new BankError(lt("最多选择 10 道题作为模板", "select at most 10 questions as a template"), 400);
    const items = ids.map((id) => getItem(owner, bankId, id));
    const body = await deriveProfile(items, { vocab: vocabFor(bank), model: bank.allow_model, bank });
    return {
      label: lt(`${items.length} 道选中的题目`, `${items.length} selected question${items.length === 1 ? "" : "s"}`),
      profile: { ...body, items_hash: itemsHash(items), computed_at: Date.now() },
      exemplars: items,
    };
  }
  if (ref.style) {
    return { label: lt("风格模板", "style template"), profile: { ...styleProfile(ref.style), items_hash: "style", computed_at: Date.now() }, exemplars: [] };
  }
  throw new BankError(lt("请选择一个分类、若干题目或风格模板", "choose a category, some questions or a style template"), 400);
}

// ── Answers ─────────────────────────────────────────────────────────

/**
 * Numeric value of an answer: "12", "12 cm", "$12$", "1/2", "\frac{1}{2}",
 * "0.5", "-3", "1 1/2", "x = 4", "1,200", "50%" (→ 50). Null when the
 * answer is not a single number (optionally followed by a unit).
 */
export function parseNumber(answer: string): number | null {
  let s = answer
    .normalize("NFKC")
    .replace(/\$/g, "")
    .replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "($1)/($2)")
    .replace(/\\(?:,|;|!| |quad|text\s*\{([^{}]*)\}|mathrm\s*\{([^{}]*)\})/g, (_m, a?: string, b?: string) => ` ${a ?? b ?? ""} `)
    .replace(/[−–]/g, "-")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .trim();
  s = s.replace(/^(?:答案|答|结果|解|answer|ans)\s*[:：]?\s*/i, "").replace(/^[a-z]\s*=\s*/i, "").trim();
  // Simple parenthesised fraction from \frac: (a)/(b) with plain numbers.
  s = s.replace(/^\((-?\d+(?:\.\d+)?)\)\/\((-?\d+(?:\.\d+)?)\)/, "$1/$2");
  const m = s.match(/^(-?\d*\.?\d+)(?:\s+(\d+)\s*\/\s*(\d+)|\s*\/\s*(-?\d*\.?\d+))?/);
  if (!m) return null;
  const rest = s
    .slice(m[0].length)
    .replace(/\^\s*\{?\s*\d\s*\}?|[²³]/g, "")
    .trim();
  // Anything left must be a unit (letters, CJK, %, °), not more numbers or operators.
  if (rest && (/\d/.test(rest) || /^[+\-*/×÷=^]/.test(rest))) return null;
  let v = Number(m[1]);
  if (m[2] && m[3]) v = (v < 0 ? -1 : 1) * (Math.abs(v) + Number(m[2]) / Number(m[3]));
  else if (m[4]) v = v / Number(m[4]);
  return Number.isFinite(v) ? v : null;
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Option letter in an answer ("B", "(B)", "B. 12", "选B"), or null. */
function answerLetter(answer: string, optionCount: number): string | null {
  const s = answer.normalize("NFKC").trim().replace(/^(?:答案|答|选|answer|option)\s*[:：]?\s*/i, "");
  const m = s.match(/^\(?([A-Ja-j])\)?(?=$|[\s.、:：)．,，])/);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  return LETTERS.indexOf(letter) < optionCount ? letter : null;
}

/** "Select all …" questions: several options can be correct; the answer is a set of letters ("A, D"). */
const SELECT_ALL = /\b(?:select|choose|tick|circle|colou?r|mark|pick|shade) (?:all|every|each)\b|\ball (?:of )?the (?:items|options|answers|ones|cards|shapes|numbers) (?:that|which)\b|选出所有|全部选出|所有(?:正确|符合)|多选|哪几(?:个|项|种|样)/i;

export function isSelectAll(stem: string): boolean {
  return SELECT_ALL.test(stem);
}

/** All option letters an answer names ("A, D", "A and D", "A、D", "AD"), sorted; null if it is not a list of letters. */
export function answerLetters(answer: string, optionCount: number): string[] | null {
  const s = answer
    .normalize("NFKC")
    .trim()
    .replace(/^(?:答案|答|选|answers?|options?)\s*[:：]?\s*/i, "")
    .replace(/\b(?:and|or)\b|和|与|及/gi, ",")
    .replace(/[()（）.]/g, " ")
    .trim();
  if (!/^[A-Ja-j](?:[\s,，、;；&/+]*[A-Ja-j])*$/.test(s)) return null;
  const letters = [...new Set(s.toUpperCase().match(/[A-J]/g) ?? [])].sort();
  return letters.length && letters.every((l) => LETTERS.indexOf(l) < optionCount) ? letters : null;
}

/** Letters an answer names: letters, or option texts (one or several, separated by commas / "and"). */
function resolveLetters(answer: string, options: string[]): string[] | null {
  const direct = answerLetters(answer, options.length);
  if (direct) return direct;
  const parts = answer.split(/\s*(?:,|，|、|;|；|\band\b|和|与)\s*/i).filter(Boolean);
  const letters = parts.map((p) => resolveLetter(p, options));
  return letters.length && letters.every(Boolean) ? [...new Set(letters as string[])].sort() : null;
}

/** Letter of the option an answer names: its letter, or an option text it equals. */
function resolveLetter(answer: string, options: string[]): string | null {
  const l = answerLetter(answer, options.length);
  if (l) return l;
  const norm = (x: string) => x.normalize("NFKC").replace(/\$|\s/g, "").toLowerCase();
  const idx = options.findIndex((o) => norm(o) === norm(answer));
  if (idx >= 0) return LETTERS[idx];
  const n = parseNumber(answer);
  if (n !== null) {
    const hits = options.map((o, i) => [parseNumber(o), i] as const).filter(([v]) => v !== null && sameNumber(v, n));
    if (hits.length === 1) return LETTERS[hits[0][1]];
  }
  return null;
}

// ── Model calls ─────────────────────────────────────────────────────

const GENERATE_SYSTEM = `You write new original math questions for a teacher's question bank, of the same type as a class of existing questions (同类创编).
Match the profile exactly: same question type, same skill and knowledge points, same grade and difficulty, same answer form and the same way of wording and structuring the stem.
The example questions show the type only — do NOT copy them. Every question you write needs a new context, new numbers and new wording, while testing the same skill at the same difficulty. The questions must also differ from each other.
Rules:
- Multiple choice: exactly the required number of options, all different, exactly one correct; "options" holds the option texts without letters; "answer" is only the letter of the correct option (A, B, C, …). Wrong options should be plausible (typical mistakes).
- "Select all" questions (the examples ask to select / tick all that apply): "answer" lists every correct letter, e.g. "A, D". That set must be the ONLY one that works: check every other combination of the options (e.g. other items that add up to the same total) and change the numbers until exactly one set fits.
- Numeric: "answer" is a single number, with a unit if the question needs one (e.g. "12 cm"); fractions as a/b.
- Use $...$ for inline LaTeX math.
- Each question is self-contained and well-posed, with exactly one correct answer; check the answer by solving it yourself in "solution".
- Never refer to a figure, table or picture that is not there. If the profile needs a figure, describe the figure precisely in words in the stem (shapes, labels, lengths, positions) so that it can be drawn from the text.
Write Chinese for stems, options, solutions and hints.
Return JSON only: {"questions": [{"stem": string, "type": "multiple_choice"|"numeric"|"short_answer"|"proof"|"other", "options"?: string[], "answer": string, "solution": string, "hints"?: string[], "difficulty"?: 1-5, "knowledge_points"?: string[]}]}`;

const FIGURE_RULE = "- Never refer to a figure, table or picture that is not there. If the profile needs a figure, describe the figure precisely in words in the stem (shapes, labels, lengths, positions) so that it can be drawn from the text.";
const FIGURE_RULE_WITH_SPECS =
  '- Questions with a figure: put it in "figure" as a figure spec (see FIGURES below); the program draws it in the template\'s style. The stem refers to the figure the way the examples do and must not repeat information that only the figure should give. Copy the layout of the examples\' figures (e.g. the same number of cards with the same kind of picture), never their pictures, logos or brand names.';

const FIGURE_CHECK_SYSTEM = `You check a figure drawn for a maths question. You get the question, the description the figure should match, and the figure image.
Say whether the image shows exactly what the description says (every number, label, time, value and shape) and whether it fits the question. It also fails when anything covers something else (a shape drawn over a face, a figure, a label or text), when text is cut off or overlaps other text, or when part of the drawing runs outside the picture. List concrete problems.
Return JSON only: {"ok": true|false, "problems": "…"}`;

const RESOLVE_SYSTEM = `You solve math questions independently and carefully. For each question, work it out and give only the final answer.
- Multiple choice: the letter of the correct option (A, B, C, …).
- "Select all" questions: every correct letter, e.g. "A, D". If more than one different set of options fits, answer "unsolvable".
- Numeric: the number, with a unit if the question asks for one.
- If a question is ambiguous, has no correct option or cannot be solved, answer "unsolvable".
- Multiple choice with one correct option: work the value out BEFORE reading the options and also give it in "value" (the value itself, not a letter).
- Numeric: if a DIFFERENT answer also satisfies every condition (another case, another root the conditions do not exclude) and you have checked that it really fits, give it in "other"; otherwise leave "other" out.
Return JSON only: {"answers": [{"n": number, "answer": string, "value"?: string, "other"?: string}]} with one entry per question number.`;

const JUDGE_SYSTEM = `You review generated math questions against the profile of the question type they should belong to.
Score each question 1–5 for fit: 5 = clearly the same type (same skill, knowledge points, grade, difficulty, answer form, stem style, figure layout); 3 = acceptable; 1 = a different kind of question, wrong difficulty or grade, or badly posed.
Judge the type and layout only: the answer key is checked separately (an independent solver and the program), so do not lower the score because you think the answer is wrong. But a figure that shows the answer (e.g. the people already placed in the asked order, the result written on the picture) makes the question pointless: score it 1.
Give a short reason (one sentence, Chinese).
Return JSON only: {"scores": [{"n": number, "score": 1-5, "reason": string}]} with one entry per question number.`;

const str = z.union([z.string(), z.number()]).transform((v) => String(v));
const generatedSchema = z.object({
  questions: z
    .array(
      z.object({
        stem: z.string().min(1),
        type: z.string().optional(),
        options: z.array(str).optional().nullable(),
        answer: str,
        solution: z.string().optional().nullable(),
        hints: z.array(z.string()).optional().nullable(),
        difficulty: z.coerce.number().optional().nullable().catch(undefined),
        knowledge_points: z.array(z.string()).optional().nullable(),
        figure: z.unknown().optional().nullable(),
      }),
    )
    .min(1),
});
const resolveSchema = z.object({ answers: z.array(z.object({ n: z.coerce.number(), answer: str, value: str.nullish(), other: str.nullish() })) });
const judgeSchema = z.object({ scores: z.array(z.object({ n: z.coerce.number(), score: z.coerce.number(), reason: z.string().optional().default("") })) });

/** How the template's figures are to be handled in this generation. */
interface FigurePlan {
  /** New questions get figure specs drawn by the program. */
  on: boolean;
  style: FigureStyle;
  kinds: string[];
  layout?: string;
  /** The template questions show a table: every new question must have one (a drawn table). */
  tables: boolean;
  /** Shape of the template's table, as a hint (columns, rows). */
  tableHint?: string;
  /** The template questions show 3D figures: every new question must have one, of these kinds. */
  solids: string[];
  /** Number of separate figure areas the template questions have (images per question), when more than one. */
  areas?: number;
}

const SOLID_KIND_SET = new Set<string>(SOLID_KINDS);

/** Separate figure areas in most template questions (their images), 1 when there is at most one. */
function areaCount(exemplars: Pick<Item, "images">[]): number {
  const counts = exemplars.map((e) => e.images.length).filter((n) => n > 0).sort((a, b) => a - b);
  return counts.length ? Math.min(4, counts[Math.floor(counts.length / 2)]) : 1;
}

/** 3D figure kinds the template uses: from the vision model's reading, or the captions given to figures at import ("cube_stack: …"). */
export function templateSolids(exemplars: Pick<Item, "images">[], visualKinds: string[]): string[] {
  const kinds = new Set(visualKinds.filter((k) => SOLID_KIND_SET.has(k)));
  const captioned = exemplars.map((e) => e.images.map((im) => /^\s*(cube_stack|solid)\s*:/i.exec(im.caption ?? "")?.[1]?.toLowerCase()).find(Boolean));
  if (captioned.filter(Boolean).length * 2 >= exemplars.length && exemplars.length) for (const k of captioned) if (k) kinds.add(k);
  return [...kinds];
}

/** Kinds of figure in a spec (cards included). */
function figureKinds(spec: unknown): string[] {
  return specNodes(spec).map((n) => n.kind);
}

/** Whether most template questions have a table (in their text, or as the figure the vision model saw). */
export function templateTables(exemplars: Pick<Item, "stem">[], itemKinds: string[]): { required: boolean; hint?: string } {
  const withTable = exemplars.map((e) => tablesIn(e.stem)[0]).filter((t): t is ParsedTable => !!t);
  // From the figures: only when most of them are tables (a card sheet with prices is not a table).
  const required = withTable.length > 0 ? withTable.length * 2 >= exemplars.length : itemKinds.length > 0 && itemKinds.filter((k) => k === "table").length * 2 >= itemKinds.length;
  const t = withTable[0];
  const hint = t ? `${t.headers.length} columns (${t.headers.map((h) => `"${h}"`).join(", ")}), ${t.rows.length} rows` : undefined;
  return { required, hint };
}

/** A figure spec contains a table (on its own or on a card). */
function hasTableFigure(spec: unknown): boolean {
  return specNodes(spec).some((n) => n.kind === "table");
}

/** Notes on the template questions as templates (template_hint: the vision model's analysis, possibly edited), distinct, at most 3. */
export function templateHints(items: Pick<Item, "template_hint">[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const it of items) {
    const h = it.template_hint?.trim();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    out.push(h.slice(0, 1000));
    if (out.length === 3) break;
  }
  return out;
}

function hintsText(hints: string[]): string {
  return hints.length
    ? `TEMPLATE NOTES — how these template questions work (from analysing the original pages; the teacher may have edited them). Follow them for structure, figure/table role and number range; they never override the rules:\n${hints.map((h) => `- ${h.replace(/\s+/g, " ")}`).join("\n")}`
    : "";
}

function profileText(p: TemplateProfile, figures?: FigurePlan, hints: string[] = []): string {
  const lines = [
    `Summary: ${p.summary}`,
    `Question type: ${p.type}${p.option_count ? ` with exactly ${p.option_count} options` : ""}`,
    p.grade ? `Grade: ${p.grade}` : "",
    p.difficulty_range ? `Difficulty (1–5): ${p.difficulty_range[0] === p.difficulty_range[1] ? p.difficulty_range[0] : `${p.difficulty_range[0]}–${p.difficulty_range[1]}`}` : "",
    p.answer_form ? `Answer form: ${p.answer_form}` : "",
    p.stem_structure ? `Stem structure: ${p.stem_structure}` : "",
    p.knowledge_points.length ? `Knowledge points: ${p.knowledge_points.join("; ")}` : "",
    figures?.on
      ? `Figure: these questions come with a figure${figures.kinds.length ? ` (kinds: ${figures.kinds.join(", ")})` : ""}${figures.layout ? `; layout: ${figures.layout}` : ""}. Give each new question a figure of the same kind and layout in "figure"${figures.kinds.length && !figures.tables && !figures.kinds.includes("table") ? ` — keep the examples' kind (${figures.kinds.join(", ")}); do not turn it into a table or a sentence${figures.kinds.includes("svg") ? '; where the examples\' figure is "svg", use a program kind from the guide when one fits (e.g. "street" for houses or trees in a row) — "svg" only when none does' : ""}` : ""}.${
          figures.tables
            ? ` TABLE: the example questions present their data in a table${figures.tableHint ? ` (e.g. ${figures.tableHint})` : ""}. Every new question MUST include a table of the same kind — new data, same layout — as "figure": {"kind":"table",…} (or a table on a card); do not write the table in the stem and do not replace it by a sentence.`
            : ""
        }${
          figures.areas && figures.areas > 1
            ? ` AREAS: each example has ${figures.areas} separate figure areas (e.g. the items with their prices, then the answer choices). Draw them as {"kind":"group","parts":[…]} with one part per area, in the same order — answer choices to tick as cards with "columns": 1 and "checkbox": true.`
            : ""
        }${
          figures.solids.length
            ? ` 3D: the example questions show 3D figures. Every new question MUST include a program-drawn 3D figure with the same layout and the same views (new numbers/arrangement); never describe the solid in words instead of drawing it. Use {"kind":"cube_stack",…} for anything built from blocks — cube stacks, steps, buildings (plain blocks: "unit_lines": false; a curved, sloping or pointed piece on top: "caps"; front/side/top plans: "views") — and {"kind":"solid",…} for a single solid. When the examples give plans (views) and ask which 3D drawing matches, use "cards": the first card a cube_stack with "show_stack": false and the views, then one card per option (labels A, B, C, D), each a cube_stack drawing of a different solid; exactly one option matches the plans.`
            : ""
        }`
      : p.needs_figure
        ? "Figure: these questions use a figure — describe it precisely in words in the stem."
        : "Figure: none — do not refer to any figure.",
    p.language ? `Source questions are written in ${p.language === "zh" ? "Chinese" : "English"}.` : "",
  ];
  lines.push(hintsText(hints));
  return lines.filter(Boolean).join("\n");
}

const LETTER_PREFIX = /^\s*\(?[A-Ja-j]\s*[.．、:：)]\s*/;

function toType(t: string | undefined, fallback: QuestionType): QuestionType {
  const v = (t ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (QUESTION_TYPES as readonly string[]).includes(v) ? (v as QuestionType) : fallback;
}

type Draft = Omit<Candidate, "checks" | "passed" | "adopted_item_id"> & { figureIssue?: string; figureRaw?: unknown };

/** The value at a Zod issue path, for error messages ("got …"). */
function valueAt(raw: unknown, path: Array<string | number>): unknown {
  let v: unknown = raw;
  for (const k of path) v = v && typeof v === "object" ? (v as Record<string | number, unknown>)[k] : undefined;
  return v;
}

/** Draw a question's figure spec; an unusable spec becomes `figureIssue`. */
/** Names models use for constructions the geometry spec has under another name. */
function normaliseSpec(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(normaliseSpec);
  if (!raw || typeof raw !== "object") return raw;
  const o = Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, normaliseSpec(v)]));
  if ((o.op === "equilateral_triangle" || o.op === "regular_triangle") && Array.isArray(o.ids) && o.ids.length === 3) {
    const sides = o.sides && typeof o.sides === "object" ? Object.values(o.sides as Record<string, unknown>).find((v) => typeof v === "number") : undefined;
    return { op: "regular_polygon", ids: o.ids, side: typeof o.side === "number" ? o.side : typeof o.length === "number" ? o.length : (sides ?? 4) };
  }
  return o;
}

function drawFigure(rawSpec: unknown, style: FigureStyle): { figure?: CandidateFigure; figureIssue?: string } {
  if (rawSpec === undefined || rawSpec === null) return {};
  const raw = normaliseSpec(rawSpec);
  const parsed = visualSpecSchema.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    const got = i ? valueAt(raw, i.path.filter((p): p is string | number => typeof p !== "symbol")) : undefined;
    const gotText = got === undefined ? "" : ` (got ${clip(JSON.stringify(got), 80)})`;
    return { figureIssue: lt(`图形描述无效：${i?.path.join(".")} ${i?.message}${gotText}`, `invalid figure spec: ${i?.path.join(".")} ${i?.message}${gotText}`) };
  }
  try {
    const v = buildVisual(parsed.data, style);
    return { figure: { spec: parsed.data, svg: v.svg, description: v.description, source: v.source, verified: v.verified }, ...(v.issues.length ? { figureIssue: v.issues.join(lt("；", "; ")) } : {}) };
  } catch (e) {
    return { figureIssue: lt(`无法绘制图形：${errText(e)}`, `the figure could not be drawn: ${errText(e)}`) };
  }
}

/** The question as a solver or judge sees it: stem plus the exact description of its figure. */
function withFigureText<T extends { stem: string; figure?: CandidateFigure }>(d: T): T {
  return d.figure ? { ...d, stem: `${d.stem}\n[Figure: ${d.figure.description}]` } : d;
}

function toDraft(q: z.infer<typeof generatedSchema>["questions"][number], p: TemplateProfile, style: FigureStyle = DEFAULT_STYLE): Draft {
  const type = toType(q.type ?? undefined, p.type);
  const options = q.options?.length ? q.options.map((o) => o.replace(LETTER_PREFIX, "").trim()) : undefined;
  let answer = q.answer.trim();
  if (type === "multiple_choice" && options) {
    const many = isSelectAll(q.stem) ? resolveLetters(answer, options) : null;
    answer = many ? many.join(", ") : (answerLetter(answer, 26) ?? answer);
  }
  const d = typeof q.difficulty === "number" && Number.isFinite(q.difficulty) ? Math.min(5, Math.max(1, Math.round(q.difficulty))) : undefined;
  const kps = (q.knowledge_points ?? []).map((k) => k.trim()).filter(Boolean);
  // A table written into the stem becomes a drawn table (when the question has no other figure).
  let stem = q.stem.trim();
  let figureSpec = q.figure;
  const stemTable = tablesIn(stem)[0];
  if (stemTable && (figureSpec === undefined || figureSpec === null)) {
    figureSpec = { kind: "table", headers: stemTable.headers, rows: stemTable.rows };
    stem = withoutTables(stem);
  }
  return {
    id: newId(),
    stem,
    type,
    options,
    answer,
    solution: q.solution?.trim() || undefined,
    hints: (q.hints ?? []).map((h) => h.trim()).filter(Boolean),
    grade: p.grade,
    difficulty: d ?? (p.difficulty_range ? Math.round((p.difficulty_range[0] + p.difficulty_range[1]) / 2) : undefined),
    knowledge_points: (kps.length ? kps : p.knowledge_points).slice(0, 20),
    ...drawFigure(figureSpec, style),
    ...(figureSpec !== undefined && figureSpec !== null ? { figureRaw: figureSpec } : {}),
  };
}

const FIGURE_FIX_SYSTEM = `You fix the figure specs of generated maths questions. Each question below has a figure spec the program could not use (the error is given), is missing a figure that questions of this type must have, or has a figure that gives the answer away.
For each question return a corrected "figure" that follows the FIGURES guide exactly (only the kinds and fields listed there), shows exactly the information the question gives — never the answer or anything the student has to work out (no names, labels or positions that show the result) — and keeps the same intent as the original spec. Do not change the question.
Return JSON only: {"fixes":[{"n":1,"figure":{…}}]}`;

/** One repair round for figures the program could not draw, or that a required kind is missing from. */
async function repairFigures(
  drafts: Draft[],
  figures: FigurePlan,
  inLang: <T>(fn: () => Promise<T>) => Promise<T>,
  svgChecks = new Map<number, Check>(),
  wanted: (i: number) => boolean = () => true,
): Promise<number[]> {
  const needs = (d: Draft, i: number): string | undefined => {
    if (d.figureIssue && !d.figure) return d.figureIssue;
    const svg = svgChecks.get(i);
    if (svg && !svg.ok && !svg.skipped) return `${svg.detail} — draw it with a program kind from the guide if one fits (e.g. "star" for a star cut into pieces, "speech" for someone saying something, "street" for houses or trees in a row), not "svg"; if "svg" is the only way, make sure nothing covers anything else`;
    const angles = d.figure?.source === "program" ? angleCheck(d) : null;
    if (angles && !angles.ok) return `${angles.detail} — change the figure's numbers so that they match the question`;
    const leak = answerLeak(d);
    if (leak) return `${leak} — draw only what the question gives (e.g. the houses without names, or the points without the names that are asked for)`;
    if (figures.solids.length && !figureKinds(d.figure?.spec).some((k) => SOLID_KIND_SET.has(k))) return `a 3D figure (${figures.solids.join(" or ")}) is required`;
    if (figures.tables && !hasTableFigure(d.figure?.spec) && !tablesIn(d.stem).length) return "a table figure is required";
    return undefined;
  };
  const todo = drafts.map((d, i) => ({ d, i, why: wanted(i) ? needs(d, i) : undefined })).filter((x) => x.why);
  if (!todo.length) return [];
  let res: { fixes: Array<{ n: number; figure?: unknown }> };
  try {
    res = await inLang(() =>
      chatJson({
        system: `${FIGURE_FIX_SYSTEM}\n\n${VISUAL_GUIDE}`,
        user: todo
          .map(({ d, i, why }) => `${describeItem(d, i + 1, true)}\nProblem: ${why}${d.figureRaw !== undefined ? `\nSpec given: ${clip(JSON.stringify(d.figureRaw), 4000)}` : ""}`)
          .join("\n\n"),
        schema: z.object({ fixes: z.array(z.object({ n: z.coerce.number(), figure: z.unknown().optional() })).default([]) }),
        schemaName: "FigureFixes",
        temperature: 0,
        noCache: true,
        maxTokens: 8000,
      }),
    );
  } catch {
    return [];
  }
  const fixed: number[] = [];
  const tried = new Map<Draft, string>();
  for (const f of res.fixes) {
    const d = drafts[Math.round(f.n) - 1];
    if (!d || !todo.some((t) => t.d === d) || f.figure === undefined || f.figure === null) continue;
    const drawn = drawFigure(f.figure, figures.style);
    if (!drawn.figure) {
      tried.set(d, drawn.figureIssue ?? "");
      continue;
    }
    d.figure = drawn.figure;
    d.figureIssue = drawn.figureIssue;
    d.figureRaw = f.figure;
    fixed.push(drafts.indexOf(d));
  }
  // Say on the check what the repair round did when it did not help.
  for (const { d } of todo)
    if (!d.figure && d.figureIssue && !fixed.includes(drafts.indexOf(d)) && !/重画|redraw/.test(d.figureIssue))
      d.figureIssue = `${d.figureIssue} — ${tried.has(d) ? lt(`重画一次仍无效：${tried.get(d)}`, `still unusable after one redraw: ${tried.get(d)}`) : lt("重画一次，模型没有给出新图", "one redraw asked, the model gave no new figure")}`;
  return fixed;
}

// ── Checks ──────────────────────────────────────────────────────────

const check = (ok: boolean, detail: string, skipped?: boolean): Check => ({ ok, detail: clip(detail, 1000), ...(skipped ? { skipped: true } : {}) });

export function formatCheck(c: Draft, p: TemplateProfile): Check {
  const issues: string[] = [];
  if (c.type !== p.type) issues.push(lt(`题型为${typeName(c.type)}，应为${typeName(p.type)}`, `type is ${typeName(c.type)}, expected ${typeName(p.type)}`));
  if ([...c.stem.replace(/\s+/g, "")].length < 8) issues.push(lt("题干过短", "stem is too short"));
  if (!c.answer.trim()) issues.push(lt("缺少答案", "no answer"));
  if (c.type === "multiple_choice") {
    const opts = c.options ?? [];
    if (opts.length < 2) issues.push(lt("选项不足", "too few options"));
    else if (p.option_count && opts.length !== p.option_count) issues.push(lt(`有 ${opts.length} 个选项，应为 ${p.option_count} 个`, `${opts.length} options, expected ${p.option_count}`));
    const norm = opts.map((o) => o.normalize("NFKC").replace(/\s+/g, "").toLowerCase());
    if (opts.some((o) => !o.trim())) issues.push(lt("有空选项", "an option is empty"));
    else if (new Set(norm).size !== norm.length) issues.push(lt("选项有重复", "options are not distinct"));
    const multi = isSelectAll(c.stem);
    const letters = c.answer.trim() ? (multi ? answerLetters(c.answer, 10) : /^[A-J]$/.test(c.answer.trim()) ? [c.answer.trim()] : null) : [];
    if (c.answer.trim() && !letters) issues.push(multi ? lt(`答案“${c.answer}”不是选项字母（可多个，如 A, D）`, `answer "${c.answer}" is not a list of option letters (e.g. A, D)`) : lt(`答案“${c.answer}”不是选项字母`, `answer "${c.answer}" is not an option letter`));
    else if (letters?.some((l) => LETTERS.indexOf(l) >= opts.length)) issues.push(lt(`答案 ${c.answer} 超出选项范围`, `answer ${c.answer} is not one of the options`));
  } else if (c.type === "numeric") {
    if (c.answer.trim() && parseNumber(c.answer) === null) issues.push(lt(`答案“${c.answer}”不是一个数`, `answer "${c.answer}" is not a number`));
  }
  if (!p.needs_figure && !c.figure && usesFigure({ stem: c.stem })) issues.push(lt("题干引用了不存在的图", "the stem refers to a figure that is not there"));
  return issues.length ? check(false, issues.join(lt("；", "; "))) : check(true, lt("格式正确", "format ok"));
}

/** Compare the proposed answer with the independent one (null → cannot compare). */
function compareAnswers(c: Draft, independent: string): { same: boolean; comparable: boolean } {
  if (/^\s*unsolvable\s*$/i.test(independent)) return { same: false, comparable: true };
  if (c.type === "multiple_choice" && isSelectAll(c.stem)) {
    const mine = answerLetters(c.answer, c.options?.length ?? 0);
    const theirs = resolveLetters(independent, c.options ?? []);
    if (!mine || !theirs) return { same: false, comparable: !!mine };
    return { same: mine.join(",") === theirs.join(","), comparable: true };
  }
  if (c.type === "multiple_choice") {
    const mine = answerLetter(c.answer, c.options?.length ?? 0);
    const theirs = resolveLetter(independent, c.options ?? []);
    if (!mine || !theirs) return { same: false, comparable: !!mine };
    return { same: mine === theirs, comparable: true };
  }
  const a = parseNumber(c.answer);
  const b = parseNumber(independent);
  if (a === null || b === null) return { same: false, comparable: a !== null };
  return { same: sameNumber(a, b), comparable: true };
}

/** Programmatic arithmetic for a bare computation: mismatch detail, "ok", or null (not applicable). */
function arithmeticCheck(c: Draft): { mismatch: boolean; detail: string } | null {
  if (!bareArithmetic(c.stem)) return null;
  let stated = c.answer;
  if (c.type === "multiple_choice") {
    const l = answerLetter(c.answer, c.options?.length ?? 0);
    if (!l || !c.options) return null;
    stated = c.options[LETTERS.indexOf(l)];
  } else if (c.type !== "numeric") return null;
  const r = verifyAnswer({ statement: c.stem, answer: stated } as Omit<GeneratedProblem, "id">);
  if (!r.verified) return null;
  if (r.corrected) return { mismatch: true, detail: lt(`算式 ${r.expression} = ${r.correctAnswer}，与答案不符`, `${r.expression} = ${r.correctAnswer}, which does not match the answer`) };
  return { mismatch: false, detail: lt(`算式核对通过（${r.expression} = ${r.computed}）`, `arithmetic verified (${r.expression} = ${r.computed})`) };
}

/** The value an answer stands for: the option text for a letter, else the answer itself. */
function answerValue(c: Pick<Draft, "type" | "options" | "answer">): number | null {
  if (c.type === "multiple_choice" && c.options?.length) {
    const l = answerLetter(c.answer, c.options.length);
    return l ? parseNumber(c.options[LETTERS.indexOf(l)]) : null;
  }
  return parseNumber(c.answer);
}

/**
 * Tiles in a row: the perimeter must be (sides around the outside) × (side length) for the number
 * of tiles, and a row of triangles named a trapezium / parallelogram must have an odd / even count.
 * Works when the figure is a tile_row and the stem gives the side and either the perimeter (answer:
 * the number of tiles) or the number of tiles (answer: the perimeter). Null when not applicable.
 */
export function tileRowCheck(c: Pick<Draft, "stem" | "type" | "options" | "answer" | "figure">): { mismatch: boolean; detail: string } | null {
  const row = specNodes(c.figure?.spec).find((n) => n.kind === "tile_row") as unknown as TileRowSpec | undefined;
  if (!row) return null;
  const stem = withoutTables(c.stem).normalize("NFKC");
  const side = parseNumber(row.side_label ?? "") ?? (() => {
    const m = /(?:sides?|边长?)[^\d]{0,20}?(\d+(?:\.\d+)?)\s*(?:cm|mm|m\b|厘米|米)/i.exec(stem) ?? /(\d+(?:\.\d+)?)\s*(?:cm|mm|m|厘米|米)\s*(?:long|长)/i.exec(stem);
    return m ? parseFloat(m[1]) : null;
  })();
  if (side === null) return null;
  const perM = /(?:perimeter|周长)[^\d]{0,40}?(\d+(?:\.\d+)?)/i.exec(stem);
  const tilesM = /(\d+)\s*(?:\w+\s+)?(?:tiles|块|个)/i.exec(stem);
  const ans = answerValue(c);
  if (ans === null) return null;
  let n: number, perimeter: number;
  if (perM) {
    n = ans;
    perimeter = parseFloat(perM[1]);
  } else if (tilesM) {
    n = parseInt(tilesM[1], 10);
    perimeter = ans;
  } else return null;
  if (!Number.isInteger(n) || n < 1) return null;
  const sides = outsideSides(row.tile, n);
  const shape = rowShape(row.tile, n);
  const shapeNames = lt({ trapezium: "梯形", parallelogram: "平行四边形", triangle: "三角形", square: "正方形", rectangle: "长方形", hexagon: "六边形", "row of hexagons": "一排六边形" }[shape] ?? shape, shape);
  if (Math.abs(sides * side - perimeter) > 1e-6)
    return { mismatch: true, detail: lt(`${n} 块拼成一排，外围有 ${sides} 条边，周长应为 ${sides} × ${side} = ${sides * side}，不是 ${perimeter}`, `${n} tiles in a row have ${sides} sides around the outside, so the perimeter is ${sides} × ${side} = ${sides * side}, not ${perimeter}`) };
  if (row.tile === "triangle" && /trapezi|trapezoid|梯形/i.test(stem) && shape !== "trapezium")
    return { mismatch: true, detail: lt(`${n} 个三角形拼成的是${shapeNames}，不是梯形`, `${n} triangles in a row make a ${shape}, not a trapezium`) };
  if (row.tile === "triangle" && /parallelogram|平行四边形/i.test(stem) && shape !== "parallelogram")
    return { mismatch: true, detail: lt(`${n} 个三角形拼成的是${shapeNames}，不是平行四边形`, `${n} triangles in a row make a ${shape}, not a parallelogram`) };
  return { mismatch: false, detail: lt(`程序核对：${n} 块外围 ${sides} 条边，周长 ${sides} × ${side} = ${perimeter}`, `checked by the program: ${n} tiles have ${sides} outside sides, perimeter ${sides} × ${side} = ${perimeter}`) };
}

/** Card numbers the answer puts in each place: [after the first reflection, after both]. */
function placedCards(answer: string, firstAt: "top-right" | "bottom-left"): { first?: number; both?: number } {
  const text = answer.normalize("NFKC");
  const segs = text.split(/[;；\n，、,]|\bthen\b|\band\b|然后|再|和|→|->/i).map((x) => x.trim()).filter(Boolean);
  const out: { first?: number; both?: number; order: number[] } = { order: [] };
  for (const seg of segs) {
    const card = /(?:card|卡片?|第)\s*(\d)/i.exec(seg)?.[1] ?? /^\s*(\d)\b/.exec(seg)?.[1];
    if (!card) continue;
    const n = Number(card);
    out.order.push(n);
    const where = /(upper|top|上)[\s-]*(right|右)|右上/i.test(seg) ? "top-right" : /(lower|bottom|下)[\s-]*(left|左)|左下/i.test(seg) ? "bottom-left" : /(lower|bottom|下)[\s-]*(right|右)|右下/i.test(seg) ? "bottom-right" : null;
    if (where === firstAt) out.first = n;
    else if (where === "bottom-right") out.both = n;
  }
  // Without places: the first card named goes after the first reflection, the second after both.
  if (out.first === undefined && out.both === undefined && out.order.length >= 2) return { first: out.order[0], both: out.order[1] };
  return { first: out.first, both: out.both };
}

/**
 * "Reflected in line l, then in line m": with a reflection figure, the program knows which card shows
 * the shape after each reflection. Exactly one card must fit each place (and the shape must not be
 * symmetric), and the answer must name those cards. Null when not applicable.
 */
export function reflectionCheck(c: Pick<Draft, "type" | "options" | "answer" | "figure">): { mismatch: boolean; detail: string } | null {
  const spec = specNodes(c.figure?.spec).find((n) => n.kind === "reflection") as unknown as ReflectionSpec | undefined;
  if (!spec) return null;
  if (isOneLine(spec)) return mirrorChoiceCheck(c, spec);
  const a = reflectionAnswer(spec);
  const place = (p: string) => lt({ "top-right": "右上", "bottom-left": "左下", "bottom-right": "右下" }[p] ?? p, p);
  if (a.symmetric) return { mismatch: true, detail: lt("图形是对称的，翻折前后看不出区别，换一个不对称的图形", "the shape is symmetric, so the reflections cannot be told apart; use a shape with no line of symmetry") };
  if (a.duplicateCards.length)
    return { mismatch: true, detail: lt(`有的卡片看起来一样（卡片 ${a.duplicateCards.join("、")} 与前面的卡片相同），换别的变换或形状`, `some cards look the same (card ${a.duplicateCards.join(", ")} repeats an earlier card); use other changes or another shape`) };
  if (a.firstCards.length !== 1 || a.bothCards.length !== 1)
    return {
      mismatch: true,
      detail: lt(`卡片不对：第一次翻折后的图形应恰有一张（现有 ${a.firstCards.length} 张），两次翻折后的也应恰有一张（现有 ${a.bothCards.length} 张）`, `the cards do not work: exactly one card should show the shape after the first reflection (found ${a.firstCards.length}) and exactly one after both (found ${a.bothCards.length})`),
    };
  const text = c.type === "multiple_choice" && c.options?.length ? (c.options[LETTERS.indexOf(answerLetter(c.answer, c.options.length) ?? "")] ?? c.answer) : c.answer;
  const got = placedCards(text, a.afterFirst);
  const want = `card ${a.firstCards[0]} → ${a.afterFirst}, card ${a.bothCards[0]} → ${a.afterBoth}`;
  if (got.first === undefined || got.both === undefined) return { mismatch: true, detail: lt(`答案没有说清哪张卡放哪里；正确的是：卡片 ${a.firstCards[0]} 放${place(a.afterFirst)}，卡片 ${a.bothCards[0]} 放右下`, `the answer does not say which card goes where; correct: ${want}`) };
  if (got.first !== a.firstCards[0] || got.both !== a.bothCards[0]) return { mismatch: true, detail: lt(`正确的是：卡片 ${a.firstCards[0]} 放${place(a.afterFirst)}，卡片 ${a.bothCards[0]} 放右下（答案是卡片 ${got.first} 和 ${got.both}）`, `correct: ${want} (the answer has cards ${got.first} and ${got.both})`) };
  return { mismatch: false, detail: lt(`程序核对：卡片 ${a.firstCards[0]} 放${place(a.afterFirst)}，卡片 ${a.bothCards[0]} 放右下`, `checked by the program: ${want}`) };
}

/** The choice an answer names: the option letter, or "card 3" / "picture C" / "diagram 2" in free text (1-based). */
function chosenCard(c: Pick<Draft, "type" | "options" | "answer">, cards: number): number | null {
  if (c.type === "multiple_choice" && c.options?.length) {
    const l = answerLetter(c.answer, c.options.length);
    return l ? LETTERS.indexOf(l) + 1 : null;
  }
  const t = c.answer.normalize("NFKC");
  const m = /(?:card|picture|diagram|choice|option|shape|卡片?|图|选项)\s*([1-9A-Fa-f])\b/i.exec(t) ?? /^\s*\(?([A-Fa-f1-9])\)?\s*$/.exec(t);
  if (!m) return null;
  const n = /\d/.test(m[1]) ? Number(m[1]) : LETTERS.indexOf(m[1].toUpperCase()) + 1;
  return n >= 1 && n <= cards ? n : null;
}

/**
 * "Flip the shape across the dashed line — which picture shows the new shape?": the program knows which
 * choice is the flipped shape (squares moved and each half-shading flipped). Exactly one choice must
 * be it, no two choices may look the same, the flip must change the shape, and the options must be the
 * pictures in order.
 */
function mirrorChoiceCheck(c: Pick<Draft, "type" | "options" | "answer">, spec: ReflectionSpec): { mismatch: boolean; detail: string } {
  const a = mirrorChoiceAnswer(spec);
  const name = (n: number) => LETTERS[n - 1];
  if (a.symmetric) return { mismatch: true, detail: lt("图形关于这条线翻折后不变，换一个不对称的图形或阴影", "the shape looks the same after the flip; use a shape or shading with no symmetry across the line") };
  if (a.duplicateCards.length)
    return { mismatch: true, detail: lt(`有的选项图看起来一样（${a.duplicateCards.map(name).join("、")} 与前面的相同），换别的变换`, `some choices look the same (${a.duplicateCards.map(name).join(", ")} repeats an earlier one); use other changes`) };
  if (a.rightCards.length !== 1)
    return { mismatch: true, detail: lt(`应恰有一个选项是翻折后的图形（现有 ${a.rightCards.length} 个）`, `exactly one choice should be the flipped shape (found ${a.rightCards.length})`) };
  const right = a.rightCards[0];
  if (c.type === "multiple_choice" && c.options && c.options.length !== spec.cards.length)
    return { mismatch: true, detail: lt(`选项数（${c.options.length}）与图中的选项图数（${spec.cards.length}）不一致`, `${c.options.length} options for ${spec.cards.length} pictures; the options must be the pictures in order`) };
  const got = chosenCard(c, spec.cards.length);
  if (got === null) return { mismatch: true, detail: lt(`答案没有指明选哪一个图；正确的是 ${name(right)}`, `the answer does not name a picture; correct: ${name(right)}`) };
  if (got !== right) return { mismatch: true, detail: lt(`翻折后的图形是 ${name(right)}，不是 ${name(got)}`, `the flipped shape is ${name(right)}, not ${name(got)}`) };
  return { mismatch: false, detail: lt(`程序核对：翻折后的图形是 ${name(right)}`, `checked by the program: the flipped shape is ${name(right)}`) };
}

/** Money in cents ("$1.50", "50c", "2元", "¥3.5", "1.20"), or null. */
function money(text: string): number | null {
  const t = text.normalize("NFKC");
  let m = /(?:\$|¥|￥|A\$)\s*(\d+(?:\.\d{1,2})?)/.exec(t) ?? /(\d+(?:\.\d{1,2})?)\s*(?:元|dollars?)/.exec(t);
  if (m) return Math.round(parseFloat(m[1]) * 100);
  m = /(\d+)\s*(?:c|cents?|¢|分)\b/.exec(t) ?? /(\d+)\s*(?:c|cents?|¢|分)/.exec(t);
  if (m) return parseInt(m[1], 10);
  m = /(\d+)\s*角/.exec(t);
  return m ? parseInt(m[1], 10) * 10 : null;
}

const fmtMoney = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Texts that pair a name with a price: figure cards and table rows, and lines of the stem. */
function pricedTexts(c: Draft): string[] {
  const out: string[] = [];
  for (const node of specNodes(c.figure?.spec)) {
    const n = node as { kind: string; rows?: unknown[][]; cards?: Array<{ label?: string; caption?: string }> };
    if (n.kind === "table") for (const r of n.rows ?? []) out.push(r.map(String).join(" "));
    if (n.kind === "cards") for (const k of n.cards ?? []) out.push(`${k.label ?? ""} ${k.caption ?? ""}`);
  }
  for (const t of tablesIn(c.stem)) for (const r of t.rows) out.push(r.join(" "));
  out.push(...withoutTables(c.stem).split(/\n|;|；/));
  return out;
}

/**
 * "Select all the items that cost exactly $5": the program finds every set of options whose prices make the
 * total. Exactly one set must work and it must be the answer. Null when the question is not of this kind.
 */
export function selectionCheck(c: Pick<Draft, "stem" | "type" | "options" | "answer" | "figure">): { mismatch: boolean; detail: string } | null {
  if (c.type !== "multiple_choice" || !c.options?.length || c.options.length > 10 || !isSelectAll(c.stem)) return null;
  const totalM = /(?:exactly|total(?:ling|led)?|spent|spends|paid|pays|costs?|altogether|一共|共|总共|正好|恰好|刚好)[^\n]{0,30}?((?:\$|¥|￥)\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s*(?:元|c\b|cents?)|\d+\s*角)/i.exec(withoutTables(c.stem).normalize("NFKC"));
  const total = totalM ? money(totalM[1]) : null;
  if (total === null) return null;
  const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const texts = pricedTexts(c as Draft).map((t) => ({ t: norm(t.replace(/(?:\$|¥|￥)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:元|角|c\b|cents?)/gi, " ")), price: money(t) })).filter((x) => x.price !== null && x.t);
  const prices = c.options.map((o) => {
    const own = money(o);
    if (own !== null) return own;
    const name = norm(o);
    const hit = texts.find((x) => x.t === name) ?? texts.find((x) => name && (x.t.includes(name) || name.includes(x.t)));
    return hit ? hit.price : null;
  });
  if (prices.some((p) => p === null)) return null;
  const sets: string[][] = [];
  const n = c.options.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    let sum = 0;
    const letters: string[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) (sum += prices[i]!, letters.push(LETTERS[i]));
    if (sum === total) sets.push(letters);
  }
  const show = (l: string[]) => l.join(" + ");
  const priceList = c.options.map((o, i) => `${LETTERS[i]} ${fmtMoney(prices[i]!)}`).join(lt("，", ", "));
  if (!sets.length) return { mismatch: true, detail: lt(`没有一组选项正好是 ${fmtMoney(total)}（${priceList}）`, `no set of options makes exactly ${fmtMoney(total)} (${priceList})`) };
  if (sets.length > 1) return { mismatch: true, detail: lt(`有 ${sets.length} 组选项都是 ${fmtMoney(total)}：${sets.map(show).join("；")}，答案不唯一`, `${sets.length} sets of options make ${fmtMoney(total)}: ${sets.map(show).join("; ")} — the answer is not unique`) };
  const mine = answerLetters(c.answer, n);
  if (!mine || mine.join(",") !== sets[0].join(",")) return { mismatch: true, detail: lt(`只有 ${show(sets[0])} 正好是 ${fmtMoney(total)}，与答案 ${c.answer} 不符`, `only ${show(sets[0])} makes ${fmtMoney(total)}, not the answer ${c.answer}`) };
  return { mismatch: false, detail: lt(`程序核对：只有 ${show(sets[0])} 正好是 ${fmtMoney(total)}`, `checked by the program: only ${show(sets[0])} makes ${fmtMoney(total)}`) };
}

/**
 * The answer as the program settles it without a model (select-all totals, tile rows, reflections,
 * orderings, arithmetic — each works the whole question out, not a part of it): a check that passes or
 * fails, or undefined when none applies.
 */
export function programAnswer(c: Draft): Check | undefined {
  const odd = sanityIssue(c);
  if (odd) return check(false, lt(odd.zh, odd.en));
  const sel = selectionCheck(c) ?? tileRowCheck(c) ?? reflectionCheck(c) ?? orderingCheck(c);
  if (sel) return check(!sel.mismatch, sel.detail);
  const arith = arithmeticCheck(c);
  if (arith) return check(!arith.mismatch, arith.detail);
  return undefined;
}

/**
 * Logic checks without a model (lib/problem-sanity.ts): two options with the same value, an answer
 * the question cannot have (a count that is not a whole number, a negative size).
 */
export function sanityIssue(c: Pick<Draft, "stem" | "type" | "options" | "answer">): SanityIssue | undefined {
  if (c.type === "multiple_choice") {
    const options = c.options ?? [];
    const dup = choiceIssue(options);
    if (dup) return dup;
    if (isSelectAll(c.stem)) return undefined;
    const letter = resolveLetter(c.answer, options);
    const keyed = letter ? options[LETTERS.indexOf(letter)] : undefined;
    return keyed ? plausibilityIssue(c.stem, keyed) : undefined;
  }
  return c.type === "numeric" ? plausibilityIssue(c.stem, c.answer) : undefined;
}

/** What the independent solve said beside its answer, and what SymPy found for a bare equation. */
export interface SolveExtras {
  value?: string;
  other?: string;
  roots?: string[];
}

/** Logic checks that use the solve: the options against the solver's value, another answer that fits, the roots of a bare equation. */
export function solvedIssue(c: Pick<Draft, "stem" | "type" | "options" | "answer">, x: SolveExtras): SanityIssue | undefined {
  if (c.type === "multiple_choice") return isSelectAll(c.stem) ? undefined : choiceIssue(c.options ?? [], x.value);
  if (c.type !== "numeric") return undefined;
  return equationIssue(x.roots, c.answer) ?? uniquenessIssue({ unique: x.other ? false : undefined, other: x.other, answer: c.answer });
}

/** The answer checks the program makes without a model: a failing one, or undefined. */
export function programAnswerFailure(c: Draft): Check | undefined {
  const a = programAnswer(c);
  return a && !a.ok ? a : undefined;
}

/**
 * Cheap checks first (lib/bank/generate.ts round): which of the program's own checks a draft fails
 * before any model looks at it — format, closeness to the bank, the answer checks the program can make,
 * and a figure that cannot be right whatever it looks like (an invalid spec, a required table or 3D
 * figure missing, a stem that refers to a figure it does not have, a program figure whose conditions or
 * angles fail, a figure that gives the answer away). Model-drawn figures are not judged here (the vision
 * model does that). The names of the failing checks; empty when the draft goes on to the model checks.
 */
export function cheapFailures(c: { format: Check; novelty: Check; answer?: Check; figure?: Check }): string[] {
  return Object.entries(c)
    .filter(([, v]) => v && !v.ok && !v.skipped)
    .map(([k]) => k);
}

function answerCheck(c: Draft, independent: string | undefined, resolveError: string | undefined, how: { settled?: boolean; escalated?: boolean; extras?: SolveExtras } = {}): Check {
  const odd = sanityIssue(c) ?? solvedIssue(c, how.extras ?? {});
  if (odd) return check(false, lt(odd.zh, odd.en));
  const sel = selectionCheck(c) ?? tileRowCheck(c) ?? reflectionCheck(c) ?? orderingCheck(c);
  if (sel?.mismatch) return check(false, sel.detail);
  const arith = sel ?? arithmeticCheck(c);
  if (arith?.mismatch) return check(false, arith.detail);
  // settled by the program: no model solve was asked for
  if (how.settled && arith) return check(true, lt(`程序核对：${arith.detail}`, `checked by the program: ${arith.detail}`));
  const extra = arith ? ` ${arith.detail}` : "";
  // Checked by the program: enough for answers no solver can compare (e.g. "card 1 top right, card 4 bottom right").
  if (sel && c.type !== "multiple_choice" && c.type !== "numeric") return check(true, sel.detail);
  if (c.type !== "multiple_choice" && c.type !== "numeric") {
    return check(true, lt(`${typeName(c.type)}的答案无法自动核对，请人工检查`, `${typeName(c.type)} answers are not checked automatically; please review`) + extra, true);
  }
  if (resolveError) return check(true, lt(`独立解题未完成：${resolveError}`, `independent solve failed: ${resolveError}`) + extra, true);
  if (independent === undefined) return check(true, lt("独立解题没有给出这道题的答案", "the independent solve gave no answer for this question") + extra, true);
  const cmp = compareAnswers(c, independent);
  if (!cmp.comparable) return check(false, lt(`答案“${c.answer}”无法与独立解答“${independent}”比较`, `answer "${c.answer}" cannot be compared with the independent answer "${independent}"`) + extra);
  return cmp.same
    ? check(true, lt(`独立解答一致：${independent}`, `independent answer agrees: ${independent}`) + (how.escalated ? lt("（高强度复核）", " (high-effort re-check)") : "") + extra)
    : check(false, lt(`独立解答为 ${independent}，与答案 ${c.answer} 不一致`, `independent answer is ${independent}, not ${c.answer}`) + (how.escalated ? lt("（高强度复核后）", " (after a high-effort re-check)") : "") + extra);
}

const REWORD_SYSTEM = `You reword generated maths questions that are too close to questions already in the bank (the close question is shown with each).
Rewrite each stem with a different everyday context, different names and a different sentence structure, so that it no longer reads like the bank question.
Keep EXACTLY: every number, amount and unit; the options and their order; what the figure shows; what is asked; the answer. Keep the instruction style of the type (e.g. "Select all …") but word it differently where you can.
Return JSON only: {"stems":[{"n":1,"stem":"…"}]}`;

/** The numbers in a text, sorted (to check that a rewording kept them all). */
function numbersIn(text: string): string {
  return (text.normalize("NFKC").match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")).sort().join(" ");
}

/** Stems too close to a bank question are reworded once (same numbers, options, figure and answer). Returns the drafts changed. */
async function rewordTooClose(drafts: Draft[], bankItems: Item[], inLang: <T>(fn: () => Promise<T>) => Promise<T>, notes = new Map<number, string>()): Promise<number> {
  const index = new StemIndex<string>();
  for (const it of bankItems) index.add(it.stem, it.stem);
  const close = drafts.map((d, i) => ({ d, i, near: index.nearest(d.stem) })).filter((x) => x.near && x.near.score >= TOO_CLOSE);
  if (!close.length) return 0;
  let res: { stems: Array<{ n: number; stem: string }> };
  try {
    res = await inLang(() =>
      chatJson({
        system: REWORD_SYSTEM,
        user: close.map(({ d, i, near }) => `${describeItem(withFigureText(d), i + 1, true)}\nToo close (${Math.round(near!.score * 100)}%) to the bank question:\n${clip(near!.item, 600)}`).join("\n\n"),
        schema: z.object({ stems: z.array(z.object({ n: z.coerce.number(), stem: z.string() })).default([]) }),
        schemaName: "Rewordings",
        temperature: 0.7,
        noCache: true,
      }),
    );
  } catch (e) {
    for (const x of close) notes.set(x.i, lt(`改写失败：${errText(e)}`, `rewording failed: ${errText(e)}`));
    return 0;
  }
  for (const x of close) notes.set(x.i, lt("改写一次，模型没有给出新题干", "one rewording asked, the model gave none"));
  let changed = 0;
  for (const r of res.stems) {
    const x = close.find((c) => c.i === Math.round(r.n) - 1);
    const stem = r.stem.trim();
    if (!x || !stem) continue;
    if (numbersIn(stem) !== numbersIn(x.d.stem)) {
      notes.set(x.i, lt("改写后数字变了，未采用", "the rewording changed a number and was not used")); // a rewording must keep every number
      continue;
    }
    if (isSelectAll(x.d.stem) !== isSelectAll(stem)) {
      notes.set(x.i, lt("改写后不再是“选出所有”题，未采用", "the rewording dropped the select-all form and was not used"));
      continue;
    }
    const after = index.nearest(stem);
    if (after && after.score >= x.near!.score) {
      notes.set(x.i, lt("改写后没有更不同，未采用", "the rewording was not less similar and was not used"));
      continue;
    }
    x.d.stem = stem;
    notes.delete(x.i);
    changed++;
  }
  return changed;
}

function noveltyChecks(drafts: Draft[], bankItems: Item[], notes = new Map<number, string>()): Check[] {
  const index = new StemIndex<string>();
  for (const it of bankItems) {
    const label = it.source?.label ? `${it.source.label}: ` : "";
    index.add(lt(`题库题目「${label}${clip(it.stem.replace(/\s+/g, " "), 40)}」`, `bank question "${label}${clip(it.stem.replace(/\s+/g, " "), 40)}"`), it.stem);
  }
  return drafts.map((d, i) => {
    const near = index.nearest(d.stem);
    index.add(lt(`本批第 ${i + 1} 道候选题`, `candidate ${i + 1} of this batch`), d.stem);
    const pct = near ? Math.round(near.score * 100) : 0;
    if (near && near.score >= TOO_CLOSE) return check(false, lt(`与${near.item}过于相似（${pct}%）`, `too close to ${near.item} (${pct}%)`) + (notes.has(i) ? ` — ${notes.get(i)}` : ""));
    return check(true, near ? lt(`最相近的题目相似度 ${pct}%`, `closest question is ${pct}% similar`) : lt("没有相近的题目", "no similar question"));
  });
}

/** Angles a program-drawn figure has exactly (stars and their pieces), or [] when it has none to check. */
function figureAngles(spec: unknown): number[] {
  return specNodes(spec).flatMap((n) => (n.kind === "star" ? allStarAngles(n as unknown as StarSpec) : []));
}

const DEGREES = /(\d+(?:\.\d+)?)\s*(?:°|\^\s*\{?\s*\\circ\s*\}?|\\degree|degrees?|度)/gi;

/**
 * The angles named in the question (and a degree answer) must be angles the figure really has:
 * a star drawn with a 76° tip cannot go with "the smallest angle is 42°". Null when not applicable.
 */
export function angleCheck(d: Pick<Draft, "stem" | "answer" | "type" | "figure">): { ok: boolean; detail: string } | null {
  const have = figureAngles(d.figure?.spec);
  if (!have.length) return null;
  const said = [...d.stem.matchAll(DEGREES)].map((m) => parseFloat(m[1]));
  const ans = parseNumber(d.answer);
  if (ans !== null && (DEGREES.test(d.answer) || /angle|degree|角|度/i.test(d.stem))) said.push(ans);
  DEGREES.lastIndex = 0;
  if (!said.length) return null;
  const fmtA = (v: number) => `${Math.round(v * 100) / 100}°`;
  const off = said.filter((v) => !have.some((h) => Math.abs(h - v) <= 0.5));
  return off.length
    ? { ok: false, detail: lt(`图中的角是 ${have.map(fmtA).join("、")}，题目或答案中的 ${off.map(fmtA).join("、")} 与图不符`, `the figure's angles are ${have.map(fmtA).join(", ")}; ${off.map(fmtA).join(", ")} in the question or answer does not match the figure`) }
    : { ok: true, detail: lt(`题目中的角与图一致（${said.map(fmtA).join("、")}）`, `the angles in the question match the figure (${said.map(fmtA).join(", ")})`) };
}

/** The items of an ordered answer ("Eva, Nora, Omar, Liam"; "A → C → B"); null for anything else. */
function orderedItems(text: string): string[] | null {
  const items = text
    .normalize("NFKC")
    .split(/\s*(?:,|，|、|;|；|→|->|⇒|\bthen\b|然后)\s*/i)
    .map((x) => x.replace(/^(?:and|和)\s+/i, "").trim())
    .filter(Boolean);
  return items.length >= 3 && items.every((x) => x.length <= 30) ? items : null;
}

/** Whether the items appear in `text` in this order, each as a whole word (later items after earlier ones). */
function shownInOrder(text: string, items: string[]): boolean {
  const t = text.normalize("NFKC").toLowerCase();
  let from = 0;
  for (const it of items) {
    const esc = it.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "gu");
    re.lastIndex = from;
    const m = re.exec(t);
    if (!m) return false;
    from = m.index + m[0].length;
  }
  return true;
}

/**
 * A figure must not show the answer. Caught by the program: an ordered answer ("from left to right:
 * Eva, Nora, Omar, Liam") whose items the figure already shows in that order — points on a number line
 * by value, or the figure's description read in order — while the other options' orders are not shown.
 * Returns why, or null.
 */
export function answerLeak(d: Pick<Draft, "type" | "options" | "answer" | "figure">): string | null {
  if (!d.figure) return null;
  const opts = d.type === "multiple_choice" && d.options?.length ? d.options : null;
  const letter = opts ? answerLetter(d.answer, opts.length) : null;
  const right = opts ? (letter ? opts[LETTERS.indexOf(letter)] : null) : d.answer;
  const items = right ? orderedItems(right) : null;
  if (!items) return null;
  // Texts the figure shows in order: number-line labels left to right, then the whole description.
  const reads: string[] = [];
  for (const node of specNodes(d.figure.spec)) {
    const n = node as { kind: string; points?: Array<{ value: number; label?: string }> };
    if (n.kind === "number_line" && n.points?.length) reads.push([...n.points].sort((a, b) => a.value - b.value).map((p) => p.label ?? "").join(" ; "));
  }
  reads.push(d.figure.description ?? "");
  const others = (opts ?? []).filter((o) => o !== right).map(orderedItems).filter((x): x is string[] => !!x);
  for (const r of reads) {
    if (!shownInOrder(r, items)) continue;
    if (others.some((o) => shownInOrder(r, o))) continue; // the figure lists things in several orders: not a give-away
    return lt(`图形已经把答案呈现出来了：图中按顺序显示了 ${items.join("、")}`, `the figure gives the answer away: it already shows ${items.join(", ")} in that order`);
  }
  return null;
}

function figureCheck(d: Draft, svgCheck: Check | undefined, needTable = false, needSolid: string[] = []): Check {
  if (d.figureIssue && !d.figure) return check(false, d.figureIssue);
  if (needTable && !hasTableFigure(d.figure?.spec) && !tablesIn(d.stem).length) {
    return check(false, lt("模板题目带表格，此题没有表格", "the template questions have a table, this question does not"));
  }
  if (needSolid.length && !figureKinds(d.figure?.spec).some((k) => SOLID_KIND_SET.has(k))) {
    return check(false, lt("模板题目带立体图形，此题没有立体图形", "the template questions have a 3D figure, this question does not"));
  }
  if (!d.figure) {
    return usesFigure({ stem: d.stem })
      ? check(false, lt("题干引用了图形，但没有给出图形", "the stem refers to a figure but none was given"))
      : check(true, lt("此题不需要图形", "this question has no figure"), true);
  }
  const leak = answerLeak(d);
  if (leak) return check(false, leak);
  if (d.figure.source === "program") {
    const angles = angleCheck(d);
    if (angles && !angles.ok) return check(false, angles.detail);
    if (angles && d.figure.verified && !d.figureIssue) return check(true, `${lt("图形由程序按题目数据绘制", "the figure was drawn by the program from the question's data")}; ${angles.detail}`);
    return d.figure.verified && !d.figureIssue
      ? check(true, lt("图形由程序按题目数据绘制", "the figure was drawn by the program from the question's data"))
      : check(false, lt(`图形条件不成立：${d.figureIssue ?? ""}`, `the figure's conditions do not hold: ${d.figureIssue ?? ""}`));
  }
  return svgCheck ?? check(true, lt("图形由模型绘制，未经校验，请人工核对", "the figure was drawn by the model and is not checked; please review"), true);
}

/** Re-read model-drawn SVG figures with the vision model (needs sharp to rasterise). Keyed by draft index. */
async function checkModelFigures(drafts: Draft[], wanted: (i: number) => boolean = () => true): Promise<Map<number, Check>> {
  const out = new Map<number, Check>();
  let todo = drafts.map((d, i) => ({ d, i })).filter(({ d, i }) => d.figure?.source === "model" && wanted(i));
  // Things covering each other are found by the program first (no model call needed).
  todo = todo.filter(({ d, i }) => {
    const covered = svgOverlaps(d.figure!.svg);
    if (!covered?.length) return true;
    out.set(i, check(false, lt(`模型绘制的图形有遮挡：${covered.join("；")}`, `the model-drawn figure has things covering each other: ${covered.join("; ")}`)));
    return false;
  });
  if (!todo.length) return out;
  const sharp = await loadSharp();
  if (!sharp) return out;
  await Promise.all(
    todo.map(async ({ d, i }) => {
      try {
        const png = await sharp(Buffer.from(d.figure!.svg)).png().toBuffer();
        const res = await chatJson({
          role: "vision",
          system: FIGURE_CHECK_SYSTEM,
          user: `Question:\n${clip(d.stem, 2000)}\n\nThe figure should show: ${d.figure!.description}`,
          images: [`data:image/png;base64,${png.toString("base64")}`],
          schema: z.object({ ok: z.boolean(), problems: z.string().optional().default("") }),
          schemaName: "FigureCheck",
          temperature: 0,
          maxRetries: 1,
          keepLanguage: true,
        });
        out.set(
          i,
          res.ok
            ? check(true, lt("模型绘制的图形经视觉模型核对与描述一致", "the model-drawn figure matches its description (checked by the vision model)"))
            : check(false, lt(`模型绘制的图形与描述不符：${res.problems}`, `the model-drawn figure does not match its description: ${res.problems}`)),
        );
      } catch (e) {
        out.set(i, check(true, lt(`图形核对未完成：${errText(e)}`, `figure check failed: ${errText(e)}`), true));
      }
    }),
  );
  return out;
}

const errText = (e: unknown) => clip(e instanceof Error ? e.message : String(e), 200);

// ── Generation ──────────────────────────────────────────────────────

/** Where a generation is, for a progress display (details follow the request language). */
export interface GenerationProgress {
  stage: "template" | "figures" | "writing" | "repairing" | "rewording" | "checking_figures" | "solving" | "round_done";
  /** 1-based round; absent before the first round. */
  round?: number;
  rounds: number;
  requested: number;
  /** Questions that passed every check so far (after a round). */
  passed?: number;
  detail: string;
}

export async function generateFromTemplate(args: { owner: string; bankId: string; template: TemplateRef; count: number; onProgress?: (p: GenerationProgress) => void }): Promise<Generation> {
  // timed and its model usage counted (stats on the record, one line in the generation log)
  const m = await measured((clock) => generateRun(args, clock));
  const { data, all, rounds, tally } = m.result;
  const stats = { ...generationStats(m, { rounds, written: all.length, passed: all.filter((c) => c.passed).length }), early_rejected: tally.cheapBlocked, model_checks_skipped: tally.modelChecksSkipped, solved_by_program: tally.solvedByProgram, solve_escalated: tally.escalated };
  const g = putGeneration(args.owner, args.bankId, { ...data, stats });
  logGeneration({
    at: Date.now(),
    kind: "bank",
    bank_id: args.bankId,
    generation_id: g.id,
    label: data.template_label,
    requested: data.requested,
    stats,
    outcomes: all.map((c) => ({
      passed: c.passed,
      failed: Object.fromEntries(Object.entries(c.checks).filter(([, v]) => v && !v.ok && !v.skipped).map(([k, v]) => [k, v!.detail.slice(0, 300)])),
    })),
  });
  return g;
}

async function generateRun(
  args: { owner: string; bankId: string; template: TemplateRef; count: number; onProgress?: (p: GenerationProgress) => void },
  clock: StageClock,
): Promise<{ data: Omit<Generation, "id" | "bank_id" | "created_at">; all: Candidate[]; rounds: number; tally: { cheapBlocked: number; modelChecksSkipped: number; solvedByProgram: number; escalated: number } }> {
  const { owner, bankId, template } = args;
  const bank = getBank(owner, bankId);
  if (!bank.allow_model) throw new BankError(lt("该题库不允许将内容发送给模型服务", "this bank does not allow sending its content to the model service"), 403);
  const count = Math.min(MAX_COUNT, Math.max(1, Math.floor(Number(args.count) || 1)));
  const progress = (p: Omit<GenerationProgress, "rounds" | "requested">) => {
    clock.enter(p.stage);
    try {
      args.onProgress?.({ ...p, rounds: MAX_ROUNDS, requested: count });
    } catch {
      /* a progress listener never stops the generation */
    }
  };
  progress({ stage: "template", detail: lt("正在选取模板题…", "Picking the template questions…") });
  const { label, profile, exemplars, note: templateNote, matched } = await resolveTemplate(owner, bankId, template);
  const inLang = <T>(fn: () => Promise<T>) => inBankLanguage(bank, fn);

  // The teacher's notes on the template questions (given when importing, editable on each question).
  const hints = templateHints(exemplars);
  // 0. Template figures (scans / photos): the vision model reads what they show and their style.
  let visuals: TemplateVisuals | undefined;
  if (hasTemplateImages(exemplars)) {
    progress({ stage: "figures", detail: lt("正在读取模板图形…", "Reading the template's figures…") });
    visuals = await readTemplateVisuals(owner, bankId, exemplars, hints);
  }
  const tables = templateTables(exemplars, visuals?.itemKinds ?? []);
  const solids = templateSolids(exemplars, visuals?.kinds ?? []);
  const figures: FigurePlan = {
    on: !!visuals?.descriptions.size || tables.required || solids.length > 0 || areaCount(exemplars) > 1,
    style: visuals?.style ?? DEFAULT_STYLE,
    kinds: [...new Set([...(visuals?.kinds ?? []), ...(tables.required ? ["table"] : []), ...solids])],
    layout: visuals?.layout,
    tables: tables.required,
    tableHint: tables.hint,
    solids,
    ...(areaCount(exemplars) > 1 ? { areas: areaCount(exemplars) } : {}),
  };
  const figureNote = visuals?.note ? lt(`未能读取模板图形（${visuals.note}），新题按文字出`, `the template's figures could not be read (${visuals.note}); questions were written from the text`) : undefined;
  const baseNote = [templateNote, figureNote].filter(Boolean).join(lt("；", "; ")) || undefined;

  // 1. Write candidates.
  const exemplarText = exemplars.length
    ? `EXAMPLES — for the type only, do NOT copy (new context, new numbers, new wording; same skill and difficulty):\n\n${exemplars
        .map((e, i) => {
          const fig = visuals?.descriptions.get(e.id);
          return describeItem({ ...e, stem: clip(e.stem, 1500) }, i + 1) + (fig ? `\nFigure of example ${i + 1}: ${fig}` : "");
        })
        .join("\n\n")}`
    : "No example questions: follow the profile.";
  const system = figures.on ? `${GENERATE_SYSTEM.replace(FIGURE_RULE, FIGURE_RULE_WITH_SPECS)}\n\n${VISUAL_GUIDE}` : GENERATE_SYSTEM;

  /** Drafts stopped by the cheap checks, and drafts the model checks (solve, fit review) were spared for. */
  const tally = { cheapBlocked: 0, modelChecksSkipped: 0, solvedByProgram: 0, escalated: 0 };
  /** One round: write `ask` questions, repair, reword, check. `earlier` = candidates of earlier rounds (not to be repeated). */
  const round = async (ask: number, earlier: Candidate[], r: number): Promise<Candidate[]> => {
    const step = (stage: GenerationProgress["stage"], zh: string, en: string) => progress({ stage, round: r, detail: lt(`第 ${r} 轮 · ${zh}`, `Round ${r} · ${en}`) });
    step("writing", `正在写题（${ask} 道）…`, `writing ${ask} question${ask === 1 ? "" : "s"}…`);
    const earlierText = earlier.length
      ? `EARLIER ATTEMPTS — write different questions (new contexts and numbers), and avoid what made these fail:\n${earlier
          .map((c) => {
            const bad = Object.values(c.checks).filter((k) => !k.ok && !k.skipped).map((k) => k.detail);
            return `- "${clip(c.stem.replace(/\s+/g, " "), 140)}"${bad.length ? ` — failed: ${clip(bad.join("; "), 300)}` : " — passed"}`;
          })
          .join("\n")}`
      : "";
    const user = [`PROFILE\n${profileText(profile, figures, hints)}`, exemplarText, earlierText, `Write ${ask} new question(s) of this type.`].filter(Boolean).join("\n\n");
    let generated: z.infer<typeof generatedSchema>;
    try {
      generated = await inLang(() => chatJson({ system, user, schema: generatedSchema, schemaName: "SameTypeQuestions", temperature: 0.8, noCache: true, ...(figures.on ? { maxTokens: 12000 } : {}) }));
    } catch (e) {
      throw new BankError(lt(`生成失败：${errText(e)}`, `generation failed: ${errText(e)}`), 502);
    }
    const drafts = generated.questions.slice(0, ask * 2).map((q) => toDraft(q, profile, figures.style));
    // Figures the program could not draw (or a required kind left out) go back to the writer once, with the error.
    if (figures.on && drafts.some((d) => d.figureIssue || figureCheck(d, undefined, figures.tables, figures.solids)?.ok === false)) step("repairing", "正在修正图形…", "fixing figures…");
    if (figures.on) await repairFigures(drafts, figures, inLang);
    // Stems that read like a bank question are reworded once (same numbers, options, figure, answer).
    const rewordNotes = new Map<number, string>();
    step("rewording", "正在查重…", "checking for duplicates…");
    await rewordTooClose(drafts, listItems(owner, bankId), inLang, rewordNotes);
    // Cheap checks first: the program's own checks (no model call). A draft that fails one of them is
    // not sent to the vision model, the independent solver or the fit judge — it cannot pass anyway.
    const earlierItems = [...listItems(owner, bankId), ...earlier.map((c) => ({ stem: c.stem }) as Item)];
    const novelty = noveltyChecks(drafts, earlierItems, rewordNotes);
    const programFigure = (d: Draft) => (figures.on || d.figure || d.figureIssue ? figureCheck(d, undefined, figures.tables, figures.solids) : undefined);
    const cheap = drafts.map((d, i) => ({ format: formatCheck(d, profile), novelty: novelty[i], answer: programAnswerFailure(d), figure: programFigure(d) }));
    const blocked = new Map<number, string[]>();
    cheap.forEach((c, i) => {
      const bad = cheapFailures(c);
      if (bad.length) blocked.set(i, bad);
    });
    tally.cheapBlocked += blocked.size;

    // Model-drawn figures (no kind fitted): the vision model checks them against their description.
    if (figures.on) step("checking_figures", "正在检查图形…", "checking figures…");
    const svgChecks = figures.on ? await checkModelFigures(drafts, (i) => !blocked.has(i)) : new Map<number, Check>();
    // A model-drawn figure that does not match, or a figure whose angles contradict the question: one more repair round.
    // (a draft blocked by the format, novelty or answer checks is not redrawn: a better figure would not save it)
    const redrawable = (i: number) => !blocked.has(i) || blocked.get(i)!.every((k) => k === "figure");
    if (figures.on && drafts.some((d, i) => redrawable(i) && ((svgChecks.get(i) && !svgChecks.get(i)!.ok && !svgChecks.get(i)!.skipped) || (d.figure?.source === "program" && angleCheck(d)?.ok === false) || answerLeak(d)))) {
      step("repairing", "正在重画有问题的图形…", "redrawing figures that failed…");
      const fixed = await repairFigures(drafts, figures, inLang, svgChecks, redrawable);
      for (const i of fixed) svgChecks.delete(i);
      const again = await checkModelFigures(fixed.map((i) => drafts[i]));
      for (const [k, c] of again) svgChecks.set(fixed[k], c);
      // a redrawn figure is judged again
      for (const i of fixed) {
        const f = programFigure(drafts[i]);
        cheap[i].figure = f;
        const bad = cheapFailures(cheap[i]);
        if (bad.length) blocked.set(i, bad);
        else blocked.delete(i);
      }
    }
    // A model-drawn figure the vision model still rejects: no solve or review for it either.
    for (const [i, c] of svgChecks) {
      if (c.ok || c.skipped) continue;
      blocked.set(i, [...new Set([...(blocked.get(i) ?? []), "figure"])]);
    }

    // 2. Independent re-solve and fit judge (in parallel; neither sees the other).
    step("solving", "正在独立解题并评审…", "solving independently and reviewing…");
    const open = drafts.map((d, i) => ({ d, n: i + 1 })).filter(({ n }) => !blocked.has(n - 1));
    tally.modelChecksSkipped += drafts.length - open.length;
    // Answers the program settles (select-all totals, tile rows, reflections, orderings, bare
    // arithmetic) need no model solve; the rest are solved at the effort their grade needs.
    const settled = new Set(open.filter(({ d }) => programAnswer(d)?.ok).map(({ n }) => n));
    tally.solvedByProgram += settled.size;
    const solvable = open.filter(({ d, n }) => (d.type === "multiple_choice" || d.type === "numeric") && !settled.has(n));
    const effortOf = (d: Draft) => baseSolveEffort({ grade: d.grade ?? profile.grade, difficulty: d.difficulty ?? profile.difficulty_range?.[1] });
    const solveBatch = (items: typeof solvable, effort: SolveEffort | undefined) =>
      inLang(() =>
        chatJson({
          system: RESOLVE_SYSTEM,
          user: `Questions:\n\n${items.map(({ d, n }) => describeItem(withFigureText(d), n, false)).join("\n\n")}`,
          schema: resolveSchema,
          schemaName: "IndependentAnswers",
          temperature: 0,
          noCache: true,
          ...(effort ? { reasoningEffort: effort } : {}),
        }),
      );
    const escalated = new Set<number>();
    const extras = new Map<number, SolveExtras>();
    const noteExtras = (a: { n: number; value?: string | null; other?: string | null }) => {
      const { roots } = extras.get(Math.round(a.n)) ?? {};
      extras.set(Math.round(a.n), { ...(roots ? { roots } : {}), ...(a.value ? { value: a.value.trim() } : {}), ...(a.other ? { other: a.other.trim() } : {}) });
    };
    const resolveP = (async () => {
      const answers = new Map<number, string>();
      // the roots of a bare equation, by SymPy (nothing without the compute engine)
      await Promise.all(
        open.map(async ({ d, n }) => {
          const eq = d.type === "numeric" ? bareEquation(d.stem) : undefined;
          const roots = eq ? await solveBareEquation(eq) : undefined;
          if (roots) extras.set(n, { ...extras.get(n), roots });
        }),
      );
      if (!solvable.length) return answers;
      const groups = new Map<SolveEffort | undefined, typeof solvable>();
      for (const it of solvable) groups.set(effortOf(it.d), [...(groups.get(effortOf(it.d)) ?? []), it]);
      const results = await Promise.all([...groups].map(([effort, items]) => solveBatch(items, effort)));
      for (const r of results) {
        for (const a of r.answers) {
          answers.set(Math.round(a.n), a.answer.trim());
          noteExtras(a);
        }
      }
      // a lower-effort solve that disagrees (or finds the question unsolvable) is checked again at high
      const again = solvable.filter(({ d, n }) => escalates(effortOf(d)) && answers.has(n) && !compareAnswers(d, answers.get(n)!).same);
      if (again.length) {
        try {
          const hi = await solveBatch(again, "high");
          for (const a of hi.answers) {
            const n = Math.round(a.n);
            if (!again.some((x) => x.n === n)) continue;
            answers.set(n, a.answer.trim());
            noteExtras(a);
            escalated.add(n);
          }
        } catch {
          // the lower-effort answers stand
        }
        tally.escalated += escalated.size;
      }
      return answers;
    })();
    const judgeP = open.length
      ? inLang(() =>
          chatJson({
            system: JUDGE_SYSTEM,
            user: `PROFILE\n${profileText(profile, figures, hints)}\n\nGenerated questions:\n\n${open.map(({ d, n }) => describeItem(withFigureText(d), n, true)).join("\n\n")}`,
            schema: judgeSchema,
            schemaName: "FitScores",
            temperature: 0,
            noCache: true,
          }),
        )
      : Promise.resolve({ scores: [] as { n: number; score: number; reason: string }[] });
    const [resolved, judged] = await Promise.allSettled([resolveP, judgeP]);
    const answers = resolved.status === "fulfilled" ? resolved.value : new Map<number, string>();
    const scores = new Map<number, { score: number; reason: string }>();
    if (judged.status === "fulfilled") for (const s of judged.value.scores) scores.set(Math.round(s.n), { score: s.score, reason: s.reason.trim() });

    // 3. Checks. (Earlier rounds' questions counted as existing questions for the novelty check above.)
    const candidates: Candidate[] = drafts.map((d, i) => {
      const n = i + 1;
      const figure = figures.on || d.figure || d.figureIssue ? figureCheck(d, svgChecks.get(i), figures.tables, figures.solids) : undefined;
      const stopped = blocked.get(i);
      if (stopped) {
        // failed a cheaper check: the model checks were not run (they could not make it pass)
        const why = stopped.join(", ");
        const notRun = (what: string) => check(true, lt(`未做${what}：已有检查不通过（${why}）`, `${what === "独立解题" ? "independent solve" : "fit review"} not run: ${why} failed first`), true);
        const checks = {
          format: cheap[i].format,
          answer: cheap[i].answer ?? notRun("独立解题"),
          novelty: cheap[i].novelty,
          fit: notRun("匹配度评审"),
          ...(figure ? { figure } : {}),
        };
        const { figureIssue: _issue, figureRaw: _raw, ...candidate } = d;
        void _issue;
        void _raw;
        return { ...candidate, checks, passed: false };
      }
      const fitScore = scores.get(n);
      const fit =
        judged.status === "rejected"
          ? check(true, lt(`匹配度评审未完成：${errText(judged.reason)}`, `fit review failed: ${errText(judged.reason)}`), true)
          : !fitScore
            ? check(true, lt("评审没有给出这道题的分数", "the review gave no score for this question"), true)
            : check(fitScore.score >= JUDGE_PASS, `${lt("匹配度", "fit")} ${fitScore.score}/5${fitScore.reason ? ` — ${fitScore.reason}` : ""}`);
      const checks = {
        format: cheap[i].format,
        answer: answerCheck(d, answers.get(n), resolved.status === "rejected" ? errText(resolved.reason) : undefined, { settled: settled.has(n), escalated: escalated.has(n), extras: extras.get(n) }),
        novelty: novelty[i],
        fit,
        ...(figure ? { figure } : {}),
      };
      const passed = Object.values(checks).every((c) => c.skipped || c.ok);
      const { figureIssue: _issue, figureRaw: _raw, ...candidate } = d;
      void _issue;
      void _raw;
      return { ...candidate, checks, passed };
    });
    return candidates;
  };

  // Rounds: when fewer than `count` questions pass, write more (at most two more rounds), telling the writer what failed.
  const all: Candidate[] = [];
  let rounds = 0;
  for (let r = 0; r < MAX_ROUNDS; r++) {
    const need = count - all.filter((c) => c.passed).length;
    if (need <= 0) break;
    rounds = r + 1;
    try {
      all.push(...(await round(r === 0 ? Math.ceil(count * 1.5) : Math.min(MAX_COUNT, need + 1), all, r + 1)));
      const ok = all.filter((c) => c.passed).length;
      progress({ stage: "round_done", round: r + 1, passed: ok, detail: lt(`第 ${r + 1} 轮完成：已通过 ${Math.min(ok, count)} / ${count} 道${ok < count && r + 1 < MAX_ROUNDS ? "，继续补写" : ""}`, `Round ${r + 1} done: ${Math.min(ok, count)} of ${count} passed${ok < count && r + 1 < MAX_ROUNDS ? "; writing more" : ""}`) });
    } catch (e) {
      if (r === 0) throw e;
      break; // keep what earlier rounds produced
    }
  }
  const candidates = all;
  const passedCount = candidates.filter((c) => c.passed).length;
  const shortNote =
    passedCount < count
      ? lt(`要求 ${count} 道，通过全部检查的有 ${passedCount} 道（已补写 ${MAX_ROUNDS - 1} 轮）；未通过的题可展开查看原因`, `${count} requested, ${passedCount} passed every check (after ${MAX_ROUNDS - 1} extra rounds); the others are shown with their check results`)
      : undefined;
  const note = [baseNote, shortNote].filter(Boolean).join(lt("；", "; ")) || undefined;

  // 4. Passed first (at most `count`), then the failed ones so the UI can show why.
  const passed = candidates.filter((c) => c.passed).slice(0, count);
  const failed = candidates.filter((c) => !c.passed);
  const figure_plan = figures.on || visuals ? { kinds: (visuals?.itemKinds.length ? visuals.itemKinds : figures.kinds).slice(0, 20), layout: figures.layout?.slice(0, 300), tables: figures.tables, solids: figures.solids, ...(figures.areas ? { areas: figures.areas } : {}), ...(visuals?.note ? { note: visuals.note.slice(0, 300) } : {}) } : undefined;
  return {
    data: { template, template_label: clip(label, 200), mode: "same_type", requested: count, note, matched, ...(figure_plan ? { figure_plan } : {}), candidates: [...passed, ...failed] },
    all,
    rounds,
    tally,
  };
}

// ── Adoption ────────────────────────────────────────────────────────

/**
 * Add chosen candidates to the bank as items (origin "generated"). Already
 * adopted candidates are skipped; failed candidates may be adopted (the
 * user's choice) and are tagged "unchecked".
 */
/** Store a candidate's figure as a bank asset: PNG when sharp can rasterise it, else the SVG. */
async function saveFigureAsset(owner: string, bankId: string, fig: CandidateFigure): Promise<string> {
  const sharp = await loadSharp();
  if (sharp) {
    try {
      return saveAsset(owner, bankId, await sharp(Buffer.from(fig.svg)).png().toBuffer(), "png");
    } catch {
      /* fall through to the SVG */
    }
  }
  return saveAsset(owner, bankId, Buffer.from(fig.svg, "utf8"), "svg");
}

export async function adoptCandidates(owner: string, bankId: string, generationId: string, candidateIds: string[], opts?: { categoryId?: string }): Promise<Item[]> {
  const g = getGeneration(owner, bankId, generationId);
  // Only manual categories hold assigned questions (filters and style templates do not).
  const target = opts?.categoryId ? getCategory(owner, bankId, opts.categoryId) : undefined;
  const categoryIds = target && target.kind === "manual" ? [target.id] : [];
  const byId = new Map(g.candidates.map((c) => [c.id, c]));
  const picked: Candidate[] = [];
  for (const id of new Set(candidateIds)) {
    const c = byId.get(id);
    if (!c) throw new BankError(lt("候选题不存在", "candidate not found"), 404);
    if (!c.adopted_item_id) picked.push(c);
  }
  if (!picked.length) return [];
  const figureAssets = await Promise.all(picked.map((c) => (c.figure ? saveFigureAsset(owner, bankId, c.figure) : Promise.resolve(undefined))));
  const items = addItems(
    owner,
    bankId,
    picked.map((c, i) => ({
      origin: "generated" as const,
      generated_from: { generation_id: g.id, template_label: g.template_label },
      category_ids: categoryIds,
      fields: {
        stem: clip(c.stem, 20_000),
        type: c.type,
        options: c.options?.slice(0, 10).map((o) => clip(o, 2000)),
        answer: clip(c.answer, 5000) || undefined,
        solution: c.solution ? clip(c.solution, 20_000) : undefined,
        grade: c.grade ? clip(c.grade, 40) : undefined,
        difficulty: c.difficulty,
        knowledge_points: c.knowledge_points.slice(0, 20).map((k) => clip(k, 80)),
        tags: c.passed ? ["generated"] : ["generated", "unchecked"],
        images: figureAssets[i] ? [{ asset: figureAssets[i]!, caption: c.figure?.source === "model" ? lt("模型绘制的图形", "figure drawn by the model") : lt("题目图形", "figure") }] : [],
        language: detectLanguage(c.stem),
      },
    })),
  );
  const adopted = new Map(picked.map((c, i) => [c.id, items[i].id]));
  putGeneration(owner, bankId, { ...g, candidates: g.candidates.map((c) => (adopted.has(c.id) ? { ...c, adopted_item_id: adopted.get(c.id) } : c)) });
  return items;
}
