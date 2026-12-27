/**
 * The prover: Lean 4 statements proved by the program, without a model. This file is what the rest
 * of the app may import (with host.ts, types.ts, nat-expr.ts and bm25.ts); nothing under lib/lean
 * imports anything outside it. tests/prover-boundary.test.ts keeps both rules. lib/lean/README.md
 * says what the prover is and what goes with it when it becomes a project of its own.
 *
 * `prove` is the entry for a caller that has a statement and wants a proof (cli.ts is that caller
 * on the command line). The rest are the parts the app's own pipelines build on — the sandbox,
 * the stage table, the statement checks, the proof memory.
 */
export { parseStatement, prove, proveProblem, type ParsedStatement, type ProblemOptions, type ProblemResult, type ProveOptions, type ProveResult } from "./prove";
export { CancelledError, setProverHost, type FormalizeCheck, type FormalizeInput, type Formalized, type ProverHost } from "./host";
export { assembleLeanSource, stepCodesUpTo } from "./assemble";
export { learnFromProof, learnedPath, readLearned, worthLearning } from "./auto/learned";
export { allRules } from "./auto/rules";
export { readRuleStats, ruleStatsMarkdown, statsPath } from "./auto/stats";
export { normalizeSignature } from "./axioms";
export { compilingPrefix, dedent, dropNoGoalTactics, formatVerificationFeedback, summarizeFailure } from "./feedback";
export { goalToStatement } from "./goal-statement";
export { hammer, hammerTheorem, type HammerOutcome } from "./hammer";
export { suggestLemmasForProblem } from "./lemma-cache";
export { loogleHintsForUnknownIdentifiers, unknownIdentifiers } from "./loogle";
export { modernizeLeanSyntax } from "./modernize";
export { repairUnknownNames } from "./name-repair";
export { bigExponents, boundedMinScripts, multiplicativeOrder, orderConditions, orderHint, orderProofScripts, primePowers, type OrderCondition } from "./order-proof";
export { classifyLeanErrors, formatErrorsForRepair } from "./parse-log";
export { formatPremises, localHintsForUnknownIdentifiers, premisesEnabled, retrievePremises, type Premise, type PremiseIndexFile } from "./premises";
export { allProofs, allProofs as cachedProofs, formatRecalledProofs, noteReplayHit, proofMemoryEnabled, proofMemoryPath, proofMemorySize, readRepairs, recallProofs, recallScored, rememberProof, rememberProofs, rememberRepair, resetProofMemoryCache, type ProofMemoryEntry, type RememberArgs, type RepairPair } from "./proof-memory";
export { ProofSession, type ProofHole } from "./proof-state";
export { planStages, programReads, runProverStages, stageOf, tooManyToCount, triedTexts, type StagePhase, type StageRun, longWrittenProofMs } from "./prover-stages";
export { readingForm } from "./reading-form";
export { refuteEnabled, refuteStatement } from "./refute";
export { ReplError, shutdownReplPool } from "./repl";
export { checkLeanAvailable, verifyLeanSource, type LeanVerifyResult } from "./sandbox";
export { mainAssignmentIndex, sanitizeLeanBody, splitHeader, validateTheoremStatement } from "./sanitize";
export { labelSorry, sorryReport } from "./sorry-gate";
export { typeToProp } from "./statement-prop";
export { FIGURE_MARK, scopeNotes, statementScope, statementType, type StatementScope } from "./statement-scope";
export { EQUIVALENCE_TACTIC, EQUIVALENCE_UNIVERSE, VARIANT_KINDS, equivalenceType, statementVariants, type StatementVariant, type VariantKind } from "./statement-variants";
export { formatSuggestions, librarySearchSuggestions } from "./suggest";
export { tryTrivialTactic } from "./trivial-proof";
