/**
 * A Lean statement laid out for reading. The statement is stored on one line (the provers read one
 * line) and can run to several hundred characters; the page shows it with each hypothesis and each
 * `let` on a line of its own. Only white space changes: the text without spaces is the same.
 */
export function layoutLeanStatement(statement: string): string {
  const s = statement.replace(/\s+/g, " ").trim();
  const head = /^(theorem|lemma|example)\s+(?:(\S+)\s+)?/.exec(s);
  if (!head || (head[1] !== "example" && !head[2])) return breakLets(s);
  const start = head[1] === "example" ? `${head[1]} `.length : head[0].length;
  const rest = s.slice(start);
  // the binder groups before the colon of the goal
  const binders: string[] = [];
  let i = 0;
  const OPEN = "({[⦃";
  const CLOSE = ")}]⦄";
  while (i < rest.length && OPEN.includes(rest[i])) {
    let depth = 0;
    let j = i;
    for (; j < rest.length; j++) {
      if (OPEN.includes(rest[j])) depth++;
      else if (CLOSE.includes(rest[j]) && --depth === 0) break;
    }
    if (j >= rest.length) return breakLets(s);
    binders.push(rest.slice(i, j + 1));
    i = j + 1;
    while (rest[i] === " ") i++;
  }
  if (rest[i] !== ":" || rest[i + 1] === "=") return breakLets(s);
  const goal = breakLets(rest.slice(i + 1).trim(), "    ");
  const name = s.slice(0, start).trim();
  if (binders.length < 2 && !goal.includes("\n") && s.length <= 100) return s;
  if (!binders.length) return `${name} :\n    ${goal}`;
  return `${name}\n${binders.map((b) => `    ${b}`).join("\n")} :\n    ${goal}`;
}

/** Each `let` of a chain, and what follows the chain, on its own line. */
function breakLets(text: string, indent = "  "): string {
  if (!/(^|[:(] ?)let /.test(text)) return text;
  let out = "";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("({[⦃⟨".includes(ch)) depth++;
    else if (")}]⦄⟩".includes(ch)) depth--;
    if (ch === ";" && depth === 0 && text[i + 1] === " ") {
      out += `;\n${indent}`;
      i++;
    } else out += ch;
  }
  return out;
}
