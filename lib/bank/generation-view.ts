/**
 * How the problem generator shows a bank-templated question's checks, and how it reads the
 * streamed generation (NDJSON progress lines). Bundled into the browser: no server imports.
 */

export type CheckKey = "format" | "answer" | "novelty" | "fit" | "figure" | "counterexample";
export const CHECK_KEYS: CheckKey[] = ["answer", "counterexample", "figure", "fit", "novelty", "format"];

/** What a card's checks look like: a bank candidate's (BankProblemMeta) or a built-in problem's (GeneratedVerification). */
export interface CheckedMeta {
  passed: boolean;
  checks: Partial<Record<CheckKey, { ok: boolean; detail: string; skipped?: boolean }>>;
}

/** ok = every check ran and passed; review = passed, but a check could not run (a person should look); failed = a check failed. */
export type CardStatus = "ok" | "review" | "failed";

/** A check that could not run and needs a person (every skipped check but "this question has no figure"). */
const NO_FIGURE = /此题不需要图形|has no figure/;
const needsReview = (c: { ok: boolean; detail: string; skipped?: boolean } | undefined) => !!c?.skipped && !NO_FIGURE.test(c.detail);

export function cardStatus(meta: CheckedMeta): CardStatus {
  if (!meta.passed) return "failed";
  return CHECK_KEYS.some((k) => needsReview(meta.checks[k])) ? "review" : "ok";
}

export interface CheckIssue {
  key: CheckKey;
  kind: "failed" | "review";
  detail: string;
}

/**
 * A check's words for the card itself — the reason line and the chip's tooltip, shown without
 * anyone asking: the same sentence without the answers in it. A generated question is often
 * looked at with students watching or handed on as it stands; "独立解答为 丙、戊，与答案 … 不一致"
 * printed both answers (once a whole worked solution) on the card. The full sentence stays in
 * "检查详情", the answer behind "查看答案".
 */
export function withoutAnswers(detail: string, en = /^[\x00-\x7f]*$/.test(detail)): string {
  const recheck = /高强度复核|high-effort re-check/.test(detail) ? (en ? " (high-effort re-check)" : "（高强度复核）") : "";
  if (/^独立解答为[\s\S]*不一致|^(?:the )?independent answer is /.test(detail))
    return (en ? "the independent answer differs from the question's answer — both are in the check details" : "独立解答与题目答案不一致（两个答案见“检查详情”）") + recheck;
  if (/^独立解答一致|^(?:the )?independent answer agrees/.test(detail)) {
    const how = detail.match(/（(程序比对|模型判断形式等价)）|\((compared by the program|judged equivalent by a model)\)/)?.[0] ?? "";
    return (en ? "the independent answer agrees" + (how ? " " + how : "") : "独立解答一致" + how) + recheck;
  }
  if (/^程序计算核对|^computed by the program/.test(detail)) return en ? "the program's own computation agrees" : "程序计算核对一致";
  if (/无法与独立解答|无法比较|cannot be compared|could not be compared/.test(detail)) return en ? "the answer could not be compared with the independent answer" : "答案无法与独立解答比较";
  return detail;
}

/** The checks worth showing on the card without opening the details: failures first, then those to review. */
export function checkIssues(meta: Pick<CheckedMeta, "checks">): CheckIssue[] {
  const failed = CHECK_KEYS.flatMap((k): CheckIssue[] => {
    const c = meta.checks[k];
    return c && !c.ok && !c.skipped ? [{ key: k, kind: "failed", detail: withoutAnswers(c.detail) }] : [];
  });
  const review = CHECK_KEYS.flatMap((k): CheckIssue[] => (needsReview(meta.checks[k]) ? [{ key: k, kind: "review", detail: withoutAnswers(meta.checks[k]!.detail) }] : []));
  return [...failed, ...review];
}

/** Progress line of a streamed bank generation (see GenerationProgress in lib/bank/generate.ts). */
export interface ProgressLine {
  stage: string;
  round?: number;
  rounds: number;
  requested: number;
  passed?: number;
  detail: string;
}

/** Read an NDJSON response body line by line. */
export async function readNdjson(body: ReadableStream<Uint8Array>, onLine: (line: Record<string, unknown>) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (text: string) => {
    const t = text.trim();
    if (!t) return;
    try {
      onLine(JSON.parse(t) as Record<string, unknown>);
    } catch {
      /* not a JSON line */
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      flush(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  flush(buf + decoder.decode());
}
