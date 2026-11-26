/**
 * A generated problem's `answer` must be the final answer alone: it is compared with an
 * independent solve by a program, and it is what a card or a worksheet prints as "the answer".
 * Writers sometimes put the whole worked solution there (three rounds of a logic problem were
 * rejected because "丙、丁、戊" was compared with a page of working). splitAnswer moves such
 * text to `solution` and keeps the conclusion it states; nothing is computed or reworded.
 */
import type { GeneratedProblem } from "../types";

/** Longer than this (or more than one line / a displayed formula) is working, not an answer. */
export const ANSWER_MAX = 60;

export function looksLikeWorking(answer: string): boolean {
  const a = answer.trim();
  return a.length > ANSWER_MAX || /\n|\$\$|\\begin\{/.test(a);
}

function boxed(text: string): string | undefined {
  const i = text.lastIndexOf("\\boxed{");
  if (i < 0) return undefined;
  let depth = 0;
  for (let j = i + 6; j < text.length; j++) {
    if (text[j] === "{") depth++;
    else if (text[j] === "}" && --depth === 0) return text.slice(i + 7, j).trim() || undefined;
  }
  return undefined;
}

const MARK = /(?:答案\s*(?:为|是|[:：])|答\s*[:：]|综上(?:所述)?\s*[,，:：]?|故|所以|因此|因而|于是|从而|the answer is|therefore|hence|thus)\s*[,，:：]?\s*/gi;

/** The conclusion a worked solution states at its end, when it is short; else undefined. */
export function finalAnswerOf(working: string): string | undefined {
  const b = boxed(working);
  if (b && b.length <= ANSWER_MAX) return b;
  const text = working.trim().replace(/[。.．\s]+$/, "");
  let last = -1;
  for (const m of text.matchAll(MARK)) last = m.index! + m[0].length;
  if (last < 0) return undefined;
  const tail = text.slice(last).trim();
  // a conclusion, not another step: one clause, nothing left open
  if (!tail || tail.length > ANSWER_MAX || /[\n。；;]|\$\$/.test(tail)) return undefined;
  if ((tail.match(/\$/g)?.length ?? 0) % 2) return undefined;
  return tail;
}

/** `answer` = the final answer, the working in `solution` (unchanged when the answer is short). */
export function splitAnswer<P extends { answer: string; solution?: string }>(p: P): P & Pick<GeneratedProblem, "solution"> {
  const answer = p.answer.trim();
  if (!looksLikeWorking(answer)) return p;
  const short = finalAnswerOf(answer);
  const solution = p.solution ? (p.solution.includes(answer) ? p.solution : `${p.solution}\n\n${answer}`) : answer;
  return { ...p, solution, ...(short ? { answer: short } : {}) };
}
