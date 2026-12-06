"use client";

import { Fragment, Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Camera, Check, CheckCircle2, ChevronDown, ClipboardCheck, GraduationCap, Lightbulb, ListChecks, Loader2, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DEMO_AFTER, formatParts, type GuidedStepView, type GuidedSummary, type GuidedView } from "@/lib/guided/types";
import { LocaleSwitcher } from "../components/LocaleSwitcher";
import { AuthButton } from "../components/AuthButton";
import { MathText } from "../components/MathText";
import { api, errMsg } from "../components/bank/api";
import { ErrorNote, assetUrl } from "../components/bank/ui";
import { QuestionFigure } from "../components/QuestionFigure";

export default function GuidedPage() {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-64" />}>
      <Guided />
    </Suspense>
  );
}

const url = (id: string, path = "") => `/api/guided/${encodeURIComponent(id)}${path}`;

/**
 * 在线解题 — a problem worked one line at a time: each step shows what to do and the line to write
 * with blanks; hints open level by level; the next step opens only when this one is filled in
 * correctly (lib/guided). URL: ?id=<session> | ?session=<solved problem> (starts one from the
 * solver's solution) | ?problem=<text> (prefills the box) | nothing (the new-problem box).
 */
function Guided() {
  const { tr } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("id");
  const fromSession = params.get("session");
  // a bank question (?bank=&item=) or a generated candidate (?bank=&gen=&cand=) to start from
  const bank = params.get("bank");
  const fromBank: Record<string, string> | null =
    bank && params.get("item") ? { bank_id: bank, item_id: params.get("item")! } : bank && params.get("gen") && params.get("cand") ? { bank_id: bank, generation_id: params.get("gen")!, candidate_id: params.get("cand")! } : null;
  const startFrom: Record<string, string> | null = fromSession ? { session_id: fromSession } : fromBank;
  const startKey = startFrom ? JSON.stringify(startFrom) : "";
  const [list, setList] = useState<GuidedSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let off = false;
    api<{ sessions: GuidedSummary[] }>("/api/guided")
      .then((r) => !off && setList(r.sessions))
      .catch((e) => !off && setError(errMsg(e, tr("读取失败", "Could not load"))));
    return () => {
      off = true;
    };
  }, [reload, tr]);

  const open = useCallback((sid: string) => (refresh(), router.replace(`/guided?id=${encodeURIComponent(sid)}`)), [refresh, router]);

  return (
    <div className="relative z-10 min-h-screen">
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto max-w-screen-2xl px-4 sm:px-6">
          <div className="flex h-14 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <ListChecks className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate font-serif text-base font-bold leading-none tracking-tight">{tr("在线解题", "Guided solving")}</h1>
                <p className="truncate text-[11px] text-muted-foreground">{tr("按思路一步一步写 · 每步写对才进入下一步", "One line at a time · the next step opens when this one is right")}</p>
              </div>
            </div>
            <div className="flex items-center gap-1 sm:gap-3">
              <LocaleSwitcher />
              <Link href="/grading" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "gap-1.5")}>
                <ClipboardCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tr("批改", "Marking")}</span>
              </Link>
              <Link href="/" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "gap-1.5")}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tr("返回求解", "Back to solver")}</span>
              </Link>
              <AuthButton signedInOnly />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-screen-2xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className={cn("space-y-3", id && "hidden lg:block")}>
          <Button className="w-full gap-1.5" onClick={() => router.push("/guided")} data-testid="guided-new">
            <Plus className="h-4 w-4" />
            {tr("新的一题", "New problem")}
          </Button>
          <ErrorNote message={error} onDismiss={() => setError(null)} />
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{tr("做过的题", "My problems")}</h2>
          {!list ? (
            <Skeleton className="h-32" />
          ) : list.length === 0 ? (
            <p className="text-xs text-muted-foreground">{tr("还没有。", "None yet.")}</p>
          ) : (
            <div className="space-y-1.5" data-testid="guided-list">
              {list.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => router.push(`/guided?id=${encodeURIComponent(s.id)}`)}
                  className={cn("w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/40", id === s.id ? "border-primary/60 bg-primary/5" : "border-border/60")}
                >
                  <span className="line-clamp-2 text-[13px]">{s.problem_text}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    {s.done ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : null}
                    {s.done ? tr("已完成", "Done") : tr(`第 ${s.current + 1}/${s.total} 步`, `Step ${s.current + 1}/${s.total}`)} · {new Date(s.updated_at).toLocaleDateString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>

        <section className="min-w-0">
          {id ? <SessionPane key={id} id={id} onChanged={refresh} onDeleted={() => (refresh(), router.replace("/guided"))} /> : <NewPane key={startKey} startFrom={startFrom} initial={params.get("problem") ?? ""} onCreated={open} />}
        </section>
      </main>
    </div>
  );
}

/** The new-problem box: typed, or read from a photo; or started straight from a solved problem (?session=). */
function NewPane({ startFrom, initial, onCreated }: { startFrom: Record<string, string> | null; initial: string; onCreated: (id: string) => void }) {
  const { tr } = useI18n();
  const [text, setText] = useState(initial);
  const [figure, setFigure] = useState("");
  const [busy, setBusy] = useState<"plan" | "image" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const create = useCallback(
    async (json: Record<string, unknown>) => {
      setBusy("plan");
      setError(null);
      try {
        const r = await api<{ session: GuidedView }>("/api/guided", { method: "POST", json });
        onCreated(r.session.id);
      } catch (e) {
        setError(errMsg(e, tr("没能把这道题分成步骤", "Could not cut this problem into steps")));
        setBusy(null);
      }
    },
    [onCreated, tr],
  );

  useEffect(() => {
    if (!startFrom || started.current) return;
    started.current = true;
    void create(startFrom);
  }, [startFrom, create]);

  const readImage = async (file: File) => {
    setBusy("image");
    setError(null);
    try {
      const form = new FormData();
      form.set("image", file);
      const res = await fetch("/api/read-problem-image", { method: "POST", body: form });
      const data = (await res.json()) as { text?: string; figure?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error ?? tr("读取图片失败", "Reading the image failed"));
      setText(data.text);
      setFigure(data.figure ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="rounded-lg border border-border/60 bg-card/60 p-4 sm:p-5">
        <h2 className="font-serif text-lg font-bold">{tr("开始一道题", "Start a problem")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr(
            "输入或拍照一道题。系统把解题思路分成几步，每一步告诉你要做什么、该怎么写，写对了才展开下一步；卡住时可以要提示。",
            "Type a problem or take a photo of one. Its solution is cut into steps; each tells you what to do and how to write it, and the next opens when you get it right. Ask for a hint when stuck.",
          )}
        </p>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          className="mt-3"
          placeholder={tr("例如：甲、乙两车同时从相距 480 千米的两地相向而行，甲车每小时行 60 千米，乙车每小时行 80 千米，几小时后相遇？", "For example: Two cars start 480 km apart and drive towards each other at 60 km/h and 80 km/h. After how many hours do they meet?")}
          disabled={busy !== null}
          data-testid="guided-problem"
        />
        {text.trim() && (
          <div className="mt-2 rounded-md border border-border/50 bg-muted/20 px-3 py-2 text-sm">
            <MathText text={text} />
          </div>
        )}
        {figure && <p className="mt-2 text-xs text-muted-foreground">{tr("图形：", "Figure: ")}{figure}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={() => void create({ problem_text: text, ...(figure ? { figure } : {}) })} disabled={busy !== null || !text.trim()} className="gap-1.5" data-testid="guided-start">
            {busy === "plan" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListChecks className="h-4 w-4" />}
            {busy === "plan" ? tr("正在分步…", "Preparing the steps…") : tr("开始解题", "Start")}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void readImage(f);
            }}
          />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy !== null} className="gap-1.5">
            {busy === "image" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {busy === "image" ? tr("正在读取…", "Reading…") : tr("拍照 / 上传题目", "Photo of the problem")}
          </Button>
          {busy === "plan" && <span className="text-xs text-muted-foreground">{tr("通常需要半分钟到两分钟", "Usually half a minute to two minutes")}</span>}
        </div>
        <div className="mt-3">
          <ErrorNote message={error} onDismiss={() => setError(null)} />
        </div>
      </div>
    </div>
  );
}

function SessionPane({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const { tr } = useI18n();
  const [view, setView] = useState<GuidedView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    api<{ session: GuidedView }>(url(id))
      .then((r) => !off && setView(r.session))
      .catch((e) => !off && setError(errMsg(e, tr("读取失败", "Could not load"))));
    return () => {
      off = true;
    };
  }, [id, tr]);

  if (error && !view) return <ErrorNote message={error} />;
  if (!view) return <Skeleton className="h-64" />;

  const update = (v: GuidedView) => {
    const moved = v.current !== view.current;
    setView(v);
    if (moved) onChanged();
  };
  const remove = async () => {
    if (!window.confirm(tr("删除这道题的解题记录？", "Delete this problem's record?"))) return;
    try {
      await api(url(id), { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setError(errMsg(e, tr("删除失败", "Could not delete")));
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="guided-session">
      <Link href="/guided" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground lg:hidden">
        <ArrowLeft className="h-3.5 w-3.5" />
        {tr("返回", "Back")}
      </Link>
      <div className="rounded-lg border border-border/60 bg-card/60 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{tr("题目", "Problem")}</h2>
          <div className="flex items-center gap-2">
            <Badge variant={view.done ? "success" : "info"}>{view.done ? tr("已完成", "Done") : tr(`第 ${view.current + 1} / ${view.total} 步`, `Step ${view.current + 1} of ${view.total}`)}</Badge>
            {view.difficulty && (
              <Badge variant="outline" data-testid="guided-difficulty" title={tr("步数按题目难度安排：难度低步数少，难度高步数多", "The number of steps follows the difficulty")}>
                {tr(`难度 ${view.difficulty}/5`, `Difficulty ${view.difficulty}/5`)}
              </Badge>
            )}
            <button type="button" onClick={() => void remove()} className="text-muted-foreground hover:text-destructive" aria-label={tr("删除", "Delete")} title={tr("删除", "Delete")}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="mt-2 text-[15px] leading-relaxed">
          <MathText text={view.problem_text} />
        </div>
        {view.images && view.images.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-3" data-testid="guided-images">
            {view.images.map((im) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={im.asset} src={assetUrl(im.bank_id, im.asset)} alt={im.caption ?? tr("题目图形", "Figure")} className="max-h-72 max-w-full rounded-md border border-border/60 bg-white" />
            ))}
          </div>
        )}
        {view.svg && (
          <div className="mt-3">
            <QuestionFigure svg={view.svg} />
          </div>
        )}
        {view.figure && !view.svg && !view.images?.length && <p className="mt-2 text-xs text-muted-foreground">{tr("图形：", "Figure: ")}{view.figure}</p>}
        <div className="mt-3 flex gap-1" aria-hidden>
          {Array.from({ length: view.total }, (_, i) => (
            <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < view.current ? "bg-emerald-500" : i === view.current ? "bg-primary" : "bg-muted")} />
          ))}
        </div>
        {view.reference === "model" && (
          <p className="mt-2 text-[11px] text-muted-foreground">{tr("这道题的步骤由模型直接写出，没有经过独立验算；发现不对请告诉老师。", "These steps were written by the model without an independent check; tell your teacher if something looks wrong.")}</p>
        )}
        {view.approach && <p className="mt-2 text-xs text-muted-foreground">{tr("思路：", "Approach: ")}{view.approach}</p>}
      </div>

      <ErrorNote message={error} onDismiss={() => setError(null)} />

      {view.steps.map((s) =>
        s.done !== undefined ? (
          <div key={s.index} className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-3" data-testid="guided-step-done">
            <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" />
              {tr(`第 ${s.index + 1} 步`, `Step ${s.index + 1}`)} · {s.goal}
            </p>
            <div className="mt-1 text-[15px]">
              <MathText text={s.done} />
            </div>
            <TutorBlock id={id} step={s} onUpdate={update} onError={setError} compact />
          </div>
        ) : (
          <CurrentStep key={s.index} id={id} step={s} onUpdate={update} onError={setError} />
        ),
      )}

      {view.done && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-4 sm:p-5" data-testid="guided-done">
          <p className="flex items-center gap-2 font-serif text-lg font-bold">
            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
            {tr("这道题做完了", "Problem finished")}
          </p>
          <div className="mt-2 text-[15px]">
            {tr("答案：", "Answer: ")}
            <MathText text={view.final_answer ?? ""} />
          </div>
          {view.summary && (
            <p className="mt-2 text-xs text-muted-foreground">
              {tr(
                `共 ${view.total} 步，提交 ${view.summary.tries} 次，用了 ${view.summary.hints} 条提示${view.summary.tutors ? `，${view.summary.tutors} 步请了助教` : ""}${view.summary.demos ? `，其中 ${view.summary.demos} 步看了示范` : ""}。`,
                `${view.total} steps, ${view.summary.tries} tries, ${view.summary.hints} hints${view.summary.tutors ? `, the assistant on ${view.summary.tutors} step(s)` : ""}${view.summary.demos ? `, ${view.summary.demos} step(s) with the full line shown` : ""}.`,
              )}
            </p>
          )}
          <Link href="/guided" className={cn(buttonVariants({ size: "sm" }), "mt-3 gap-1.5")}>
            <Plus className="h-4 w-4" />
            {tr("再做一题", "Another problem")}
          </Link>
        </div>
      )}
    </div>
  );
}

/** The step being worked on: its goal, the line with an input per blank, hints, and the verdict of the last try. */
function CurrentStep({ id, step, onUpdate, onError }: { id: string; step: GuidedStepView; onUpdate: (v: GuidedView) => void; onError: (m: string | null) => void }) {
  const { tr } = useI18n();
  const [values, setValues] = useState<string[]>(() => step.last?.answers ?? Array.from({ length: step.blanks }, () => ""));
  // which blanks the last try got wrong — cleared for a blank as soon as it is edited
  const [marks, setMarks] = useState<(boolean | null)[]>(() => step.last?.correct ?? Array.from({ length: step.blanks }, () => null));
  const [busy, setBusy] = useState<"check" | "hint" | null>(null);
  const parts = formatParts(step.format);

  const submit = async () => {
    setBusy("check");
    onError(null);
    try {
      const r = await api<{ correct: boolean[]; all_correct: boolean; session: GuidedView }>(url(id, "/step"), { method: "POST", json: { step: step.index, answers: values } });
      setMarks(r.correct);
      onUpdate(r.session);
    } catch (e) {
      onError(errMsg(e, tr("提交失败", "Could not submit")));
    } finally {
      setBusy(null);
    }
  };
  const hint = async () => {
    setBusy("hint");
    onError(null);
    try {
      const r = await api<{ session: GuidedView }>(url(id, "/hint"), { method: "POST" });
      onUpdate(r.session);
    } catch (e) {
      onError(errMsg(e, tr("没能取到提示", "Could not get the hint")));
    } finally {
      setBusy(null);
    }
  };
  const wrongNow = marks.some((m) => m === false);

  return (
    <div className="rounded-lg border border-primary/50 bg-card/70 p-4 sm:p-5" data-testid="guided-step">
      <p className="text-xs font-bold uppercase tracking-wider text-primary">{tr(`第 ${step.index + 1} 步`, `Step ${step.index + 1}`)}</p>
      <div className="mt-1 text-[15px] font-medium">
        <MathText text={step.goal} />
      </div>

      <p className="mt-4 text-[11px] font-medium text-muted-foreground">{tr("书写格式 — 在空格里填写", "How to write it — fill in the blanks")}</p>
      <form
        className="mt-1.5 rounded-md border border-border/60 bg-muted/20 px-3 py-3 text-[15px] leading-[2.6]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        {parts.map((p, i) => (
          <Fragment key={i}>
            {p && <MathText text={p} className="inline" />}
            {i < parts.length - 1 && (
              <input
                value={values[i] ?? ""}
                onChange={(e) => {
                  setValues((v) => v.map((x, k) => (k === i ? e.target.value : x)));
                  setMarks((m) => m.map((x, k) => (k === i ? null : x)));
                }}
                aria-label={tr(`第 ${i + 1} 个空`, `Blank ${i + 1}`)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={busy === "check"}
                size={Math.max(6, Math.min(28, (values[i]?.length ?? 0) + 2))}
                className={cn(
                  "mx-1 inline-block h-9 rounded-md border bg-background px-2 align-middle font-mono text-sm outline-none focus:ring-2 focus:ring-primary/40",
                  marks[i] === false ? "border-destructive text-destructive" : marks[i] === true ? "border-emerald-500" : "border-border",
                )}
                data-testid="guided-blank"
              />
            )}
          </Fragment>
        ))}
        <button type="submit" className="hidden" />
      </form>

      {wrongNow && (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-destructive" role="status" data-testid="guided-wrong">
          <X className="h-4 w-4" />
          {tr("红色的空还不对，改一改再提交。", "The blanks in red are not right yet. Change them and submit again.")}
          {!step.demo && step.wrong > 0 && <span className="text-xs text-muted-foreground">{tr(`（再错 ${Math.max(0, DEMO_AFTER - step.wrong)} 次会给出示范）`, `(the full line is shown after ${Math.max(0, DEMO_AFTER - step.wrong)} more wrong tries)`)}</span>}
        </p>
      )}

      {step.hints.length > 0 && (
        <ol className="mt-3 space-y-1.5" data-testid="guided-hints">
          {step.hints.map((h, i) => (
            <li key={i} className="flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span>
                <span className="mr-1 text-xs font-medium text-amber-600 dark:text-amber-400">{tr(`提示 ${i + 1}`, `Hint ${i + 1}`)}</span>
                <MathText text={h} className="inline" />
              </span>
            </li>
          ))}
        </ol>
      )}

      {step.demo && (
        <div className="mt-3 rounded-md border border-sky-500/40 bg-sky-500/5 px-3 py-2 text-sm" data-testid="guided-demo">
          <p className="text-xs font-medium text-sky-600 dark:text-sky-400">{tr("示范 — 这一步的完整写法，照着填对后继续", "Worked line — fill it in correctly to go on")}</p>
          <div className="mt-1 text-[15px]">
            <MathText text={step.demo} />
          </div>
        </div>
      )}

      <TutorPanel step={step} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={() => void submit()} disabled={busy !== null || values.every((v) => !v.trim())} className="gap-1.5" data-testid="guided-submit">
          {busy === "check" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {tr("提交这一步", "Check this step")}
        </Button>
        <Button variant="outline" onClick={() => void hint()} disabled={busy !== null || step.hints_left === 0} className="gap-1.5" data-testid="guided-hint">
          {busy === "hint" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lightbulb className="h-4 w-4" />}
          {step.hints_left === 0 ? tr("提示已全部给出", "No more hints") : tr(`给我提示（还有 ${step.hints_left} 条）`, `Hint (${step.hints_left} left)`)}
        </Button>
        <TutorButton id={id} step={step} onUpdate={onUpdate} onError={onError} disabled={busy !== null} />
        <span className="text-xs text-muted-foreground">{tr("数学式直接用键盘写，例如 60x + 80x = 480、3/4、x^2", "Type maths plainly, e.g. 60x + 80x = 480, 3/4, x^2")}</span>
      </div>
    </div>
  );
}

/**
 * 助教 — the teaching assistant's button for one step: asks the server for the step's background
 * knowledge and detailed guidance (written once, then kept), and shows or hides it afterwards.
 */
function TutorButton({ id, step, onUpdate, onError, disabled, open, onToggle }: { id: string; step: GuidedStepView; onUpdate: (v: GuidedView) => void; onError: (m: string | null) => void; disabled?: boolean; open?: boolean; onToggle?: () => void }) {
  const { tr } = useI18n();
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    if (step.tutor) return onToggle?.();
    setBusy(true);
    onError(null);
    try {
      const r = await api<{ session: GuidedView }>(url(id, "/tutor"), { method: "POST", json: { step: step.index } });
      onUpdate(r.session);
    } catch (e) {
      onError(errMsg(e, tr("助教暂时没能准备好，请再点一次", "The assistant is not ready; ask again")));
    } finally {
      setBusy(false);
    }
  };
  // on the current step the panel is always open once written: the button then only says so
  const written = !!step.tutor && !onToggle;
  return (
    <Button
      variant="outline"
      size={onToggle ? "sm" : "default"}
      onClick={() => void ask()}
      disabled={disabled || busy || written}
      className={cn("gap-1.5", onToggle && "h-7 text-xs")}
      title={tr("助教讲解这一步用到的背景知识，并一步一步指导怎么做（不直接给出要填的内容）", "The assistant explains the background of this step and walks you through it (without giving what goes in the blanks)")}
      data-testid="guided-tutor"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GraduationCap className="h-4 w-4" />}
      {busy ? tr("助教正在准备…", "The assistant is preparing…") : written ? tr("助教已讲解", "Assistant shown") : step.tutor ? (open ? tr("收起助教", "Hide assistant") : tr("看助教讲解", "Show assistant")) : tr("助教", "Assistant")}
      {onToggle && step.tutor && <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />}
    </Button>
  );
}

/** What the assistant said about a step: background knowledge, the guidance in order, an example with other numbers. */
function TutorPanel({ step }: { step: GuidedStepView }) {
  const { tr } = useI18n();
  const t = step.tutor;
  if (!t) return null;
  return (
    <div className="mt-3 rounded-md border border-violet-500/40 bg-violet-500/5 px-3 py-3 text-sm" data-testid="guided-tutor-panel">
      <p className="flex items-center gap-1.5 text-xs font-medium text-violet-600 dark:text-violet-300">
        <GraduationCap className="h-4 w-4" />
        {tr("助教 · 背景知识", "Assistant · Background")}
      </p>
      <div className="mt-1.5 whitespace-pre-line leading-relaxed">
        <MathText text={t.background} />
      </div>
      <p className="mt-3 text-xs font-medium text-violet-600 dark:text-violet-300">{tr("这一步怎么做", "How to do this step")}</p>
      <ol className="mt-1.5 list-decimal space-y-1.5 pl-5 leading-relaxed">
        {t.guidance.map((g, i) => (
          <li key={i}>
            <MathText text={g} />
          </li>
        ))}
      </ol>
      {t.example && (
        <>
          <p className="mt-3 text-xs font-medium text-violet-600 dark:text-violet-300">{tr("类似的例子（数字不同）", "A similar example (other numbers)")}</p>
          <div className="mt-1.5 whitespace-pre-line leading-relaxed">
            <MathText text={t.example} />
          </div>
        </>
      )}
    </div>
  );
}

/** A finished step's assistant: the small button under its line, and the panel when opened. */
function TutorBlock({ id, step, onUpdate, onError }: { id: string; step: GuidedStepView; onUpdate: (v: GuidedView) => void; onError: (m: string | null) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <TutorButton
        id={id}
        step={step}
        onUpdate={(v) => {
          setOpen(true);
          onUpdate(v);
        }}
        onError={onError}
        open={open}
        onToggle={() => setOpen((o) => !o)}
      />
      {open && <TutorPanel step={step} />}
    </div>
  );
}
