import { z } from "zod";
import { chatJson, CostCapError, LlmError } from "./client";
import type { OptimizationStructure } from "../compute/optimization-solver";

// ── Schema ──────────────────────────────────────────────────────────

const categorySchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  count_variable: z.string().min(1),
  integer_type: z.enum(["even", "odd", "integer"]),
  min_sum_formula: z.string().min(1),
});

export const optimizationStructureSchema = z.object({
  objective: z.enum(["maximize", "minimize"]),
  objective_coefficients: z.record(z.string(), z.number()),
  objective_description: z.string().min(1),
  target_sum: z.number(),
  target_description: z.string().min(1),
  // empty = the problem is not of this kind (the prompt asks for that); the callers then solve it as a computation
  categories: z.array(categorySchema),
  key_insight: z.string().min(1),
});

// ── Prompt ──────────────────────────────────────────────────────────

const OPTIMIZATION_EXTRACT_SYSTEM = `你是一位数学建模专家，擅长将组合优化问题提取为结构化的数学模型。

## 你的任务
将一个"最大化/最小化"问题转化为结构化的优化模型。

## 整数类型分类
- **even**: 正偶数 (2, 4, 6, ...)。k 个最小正偶数的和 = k(k+1)
- **odd**: 正奇数 (1, 3, 5, ...)。k 个最小正奇数的和 = k²
- **integer**: 正整数 (1, 2, 3, ...)。k 个最小正整数的和 = k(k+1)/2

## 关键约束
- 每个类别的 count_variable 必须与 objective_coefficients 中的键一致
- objective_coefficients 是每个变量的系数（如 "3m+4n" → {m: 3, n: 4}）
- target_sum 是题目中给出的总和约束

## 适用范围
这个模型只描述一类问题：若干个互不相同的正偶数 / 正奇数 / 正整数，总和固定，求个数的线性组合的最大值或最小值。
如果题目不是这一类（例如"求满足某个整除、同余或其他条件的最小正整数"、函数或几何的最值、集合族的极值），不要硬套：
"categories" 返回空数组 []，"objective_coefficients" 返回 {}，"target_sum" 返回 0，其余字段照常填写（"key_insight" 写明为什么不适用）。

## 输出要求
返回 JSON：
{
  "objective": "maximize" | "minimize",
  "objective_coefficients": { "变量名": 系数 },
  "objective_description": "目标函数的中文描述",
  "target_sum": 总和数值,
  "target_description": "总和约束的中文描述",
  "categories": [
    {
      "id": "类别标识",
      "description": "类别中文描述",
      "count_variable": "计数变量名",
      "integer_type": "even" | "odd" | "integer",
      "min_sum_formula": "最小和公式（如 k(k+1)）"
    }
  ],
  "key_insight": "解题关键洞察（中文）"
}`;

// ── Main Function ───────────────────────────────────────────────────

/**
 * Use LLM to extract the optimization structure from a word problem.
 * Returns a deterministic-searchable structure.
 */
export async function extractOptimizationStructure(
  problemText: string,
): Promise<OptimizationStructure> {
  return chatJson({
    system: OPTIMIZATION_EXTRACT_SYSTEM,
    user: `提取以下优化问题的数学结构：\n\n${problemText}`,
    schema: optimizationStructureSchema,
    schemaName: "optimizationStructure",
    temperature: 0,
  });
}

/**
 * Does the structure describe a problem the deterministic search solves? It only knows one kind:
 * counts of distinct positive even / odd / plain integers with a fixed sum. Anything else — the
 * model says so with no categories, or forces a structure whose counts have no coefficient —
 * does not fit.
 */
export function optimizationStructureFits(s: OptimizationStructure): boolean {
  if (!s.categories.length || !(s.target_sum > 0)) return false;
  return s.categories.every((c) => Number.isFinite(s.objective_coefficients[c.count_variable]));
}

/**
 * The structure, or undefined when the problem has none of this kind (also when the model's reply
 * was not a structure at all: "Invalid LLM JSON for optimizationStructure … categories: Too small"
 * ended a solve of "the smallest n with n ∣ 2ⁿ + 1 and two distinct prime factors" — a "smallest"
 * problem the classifier calls optimization and this search has no model for). The caller then
 * solves the problem as a computation. Cost cap, cancellation and configuration errors pass through.
 */
export async function tryExtractOptimizationStructure(problemText: string): Promise<OptimizationStructure | undefined> {
  try {
    const s = await extractOptimizationStructure(problemText);
    return optimizationStructureFits(s) ? s : undefined;
  } catch (e) {
    if (e instanceof LlmError && !(e instanceof CostCapError) && /^Invalid LLM JSON/.test(e.message)) return undefined;
    throw e;
  }
}
