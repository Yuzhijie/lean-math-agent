/** The progress line after the computation: the answer with how it was reached — never an empty answer with "≈N/A". */
interface Computed {
  answer: string;
  answer_decimal: string;
  cross_validated: boolean;
  methods_used: string[];
}
const computedBy = (r: Computed) => r.methods_used.length > 0 && !r.methods_used.every((m) => m === "llm_fallback" || m === "explanation");
const approx = (r: Computed) => (/^-?\d/.test(r.answer_decimal) && r.answer_decimal !== r.answer ? ` (≈${r.answer_decimal})` : "");

export function computeProgressZh(r: Computed): string {
  if (!r.answer.trim()) return "计算引擎没有得出答案，由解答步骤推导";
  return `答案: ${r.answer}${approx(r)} [${r.cross_validated ? "交叉验证通过" : computedBy(r) ? "单一方法" : "模型推导，未经程序验算"}]`;
}

export function computeProgressEn(r: Computed): string {
  if (!r.answer.trim()) return "The computation engine found no answer; it is derived in the solution steps";
  return `Answer: ${r.answer}${approx(r)} [${r.cross_validated ? "cross-validated" : computedBy(r) ? "single method" : "derived by the model, not checked by the program"}]`;
}
