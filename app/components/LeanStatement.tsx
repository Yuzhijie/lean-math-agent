"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { layoutLeanStatement } from "@/lib/lean-statement-layout";

/**
 * The Lean statement of the problem — what the proof is a proof of. Shown with the formal proof
 * whether or not a proof was found, so the reader can check that the statement says what the
 * problem asks. Copy gives the stored one-line text (what the prover's command line takes).
 */
export function LeanStatement({ statement, accepted, earlier }: { statement: string; accepted?: boolean; earlier?: number }) {
  const { tr } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(statement);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // no clipboard (an insecure page): the text can still be selected
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span>{tr("Lean 陈述", "Lean statement")}</span>
          {accepted !== undefined && (
            <Badge variant={accepted ? "success" : "warning"}>{accepted ? tr("已通过检查", "Passed the checks") : tr("未通过检查", "Did not pass the checks")}</Badge>
          )}
          {!!earlier && <span className="text-xs font-normal text-muted-foreground">{tr(`另有 ${earlier} 条通过检查的写法`, `${earlier} other accepted wording${earlier > 1 ? "s" : ""}`)}</span>}
        </div>
        <Button size="sm" variant="ghost" onClick={() => void copy()} aria-label={tr("复制 Lean 陈述", "Copy the Lean statement")}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? tr("已复制", "Copied") : tr("复制", "Copy")}
        </Button>
      </div>
      <pre className="lean-code-block max-h-72" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} data-testid="lean-statement">
        {layoutLeanStatement(statement)}
      </pre>
      <p className="text-xs text-muted-foreground">
        {tr("这是题目写成 Lean 4 的样子；证明证的就是这句话。请对照原题核对它是否如实表达了题意。", "This is the problem written in Lean 4 — the sentence the proof proves. Compare it with the problem to check that it says what was asked.")}
      </p>
    </div>
  );
}
