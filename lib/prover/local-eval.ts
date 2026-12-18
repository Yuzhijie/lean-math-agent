/**
 * Measuring a local prover on what the program could not prove (`npx tsx scripts/local-prover-eval.ts`):
 * the pure part. The question it answers — the owner's of 2026-12-18 — is whether a local model
 * (OProver-8B behind MLX, in repair chains) proves statements the program's own routes left open,
 * often enough to be called without asking.
 *
 * Items = the stored sessions' statements that passed the checks and were not proved
 * (lean-recheck.ts's list), without the held-out set's `test` problems: those are never opened —
 * they are dropped by their text and only counted.
 */
import type { RecheckItem } from "../pipeline/lean-recheck";
import type { ChainStep, ChainsStop } from "./repair-chains";

const norm = (s: string) => s.replace(/\s+/g, "");

export function localEvalItems(items: RecheckItem[], heldoutTestTexts: string[]): { items: RecheckItem[]; heldOut: number } {
  const test = heldoutTestTexts.map(norm).filter((t) => t.length > 0);
  const open = items.filter((i) => i.before !== "proved" && i.before !== "no_statement" && i.theoremName && i.theoremType);
  const kept = open.filter((i) => {
    const p = norm(i.problem ?? "");
    return !test.some((t) => p === t || (t.length > 20 && p.includes(t)));
  });
  return { items: kept, heldOut: open.length - kept.length };
}

export interface LocalEvalRow {
  id: string;
  problem: string;
  statement: string;
  ok: boolean;
  stopped: ChainsStop;
  chains: number;
  rounds: number;
  /** Chain and round (1-based) of the proof. */
  provedAt?: { chain: number; round: number };
  references: number;
  ms: number;
  best?: string;
  steps: ChainStep[];
}

export interface LocalEvalMeta {
  date: string;
  model: string;
  commit?: string;
  chains: number;
  rounds: number;
  budgetMin: number;
  references: number;
  heldOut: number;
  /** Statements left out because the program's own routes prove them today. */
  byProgram?: number;
}

const minutes = (ms: number) => (ms / 60_000).toFixed(1);

/** bench/LOCAL-PROVER.md (Chinese, like the other reports). */
export function localEvalReport(rows: LocalEvalRow[], meta: LocalEvalMeta): string {
  const proved = rows.filter((r) => r.ok);
  const noReply = rows.filter((r) => r.stopped === "no_reply" || r.stopped === "unavailable");
  const judged = rows.filter((r) => !noReply.includes(r));
  const total = rows.reduce((a, r) => a + r.ms, 0);
  const firstRound = proved.filter((r) => r.provedAt?.round === 1).length;
  const replies = rows.flatMap((r) => r.steps);
  const parsed = replies.filter((s) => s.parsed).length;
  const out: string[] = [
    "# 本地证明模型评测（程序没证出的陈述）",
    "",
    `由 \`npx tsx scripts/local-prover-eval.ts\` 生成（${meta.date}${meta.commit ? `，提交 \`${meta.commit}\`` : ""}）。对象是已存会话里通过了检查、但程序没有证出的陈述；模型 ${meta.model} 按修复链工作（每轮带检索到的证明、上一稿和 Lean 的报错）。不调用收费模型。`,
    "",
    `- 预算：每条陈述 ${meta.chains} 条链 × 最多 ${meta.rounds} 轮，${meta.budgetMin} 分钟；每个提示带 ${meta.references} 条参考证明${meta.references === 0 ? "（不带检索）" : "（来自项目的证明记忆）"}。`,
    ...(meta.byProgram ? [`- 另有 ${meta.byProgram} 条陈述程序现在自己就能证出，没有交给模型。`] : []),
    `- 留出题集 test 部分的题不在其中（按题目文本排除了 ${meta.heldOut} 条，不读、不列）。`,
    "",
    "## 结果",
    "",
    `**证出 ${proved.length}/${judged.length}**${noReply.length ? `（另有 ${noReply.length} 条因模型或 Lean 没有应答而没有结果）` : ""}，共用时 ${minutes(total)} 分钟。`,
    "",
    `- 证出的 ${proved.length} 条里，${firstRound} 条在链的第一轮证出，${proved.length - firstRound} 条靠按报错修改证出。`,
    `- 模型共回答 ${replies.length} 轮，其中 ${parsed} 轮能读出证明。`,
    "",
    "| 陈述 | 结果 | 链 | 轮 | 用时（分钟） | 最接近的一稿卡在 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => {
      const what = r.ok ? `证出（第 ${r.provedAt?.chain} 条链第 ${r.provedAt?.round} 轮）` : { proof: "", chains: "没证出", time: "没证出（时间用完）", cost: "没证出（费用上限）", no_reply: "模型没有应答", unavailable: "Lean 不可用" }[r.stopped];
      return `| \`${r.id}\` ${r.problem.replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 60)} | ${what} | ${r.chains} | ${r.rounds} | ${minutes(r.ms)} | ${r.ok ? "" : (r.best ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 100)} |`;
    }),
    "",
    "## 怎么读",
    "",
    "- 这些都是程序没证出的陈述，所以这里的比例就是“加上本地模型多证出多少”。",
    "- 条数少时比例不稳：个位数的差别不说明问题。",
    "- 证出的陈述不一定忠实于原题：陈述是否忠实由 `bench/FORMALIZATION-AUDIT.md` 另行审读。",
    "",
  ];
  return out.join("\n");
}
