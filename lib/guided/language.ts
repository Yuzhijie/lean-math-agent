import { lt } from "../llm/output-locale";

/** The language the plan is written in: the problem's own, the UI's when that cannot be told. */
export function outputLanguageNote(): string {
  return lt(
    "用题目本身的语言书写所有内容（题目是中文就用中文，按中国课堂的书写规范）。",
    "Write everything in the language of the problem (English for an English problem, in the conventions of its curriculum).",
  );
}
