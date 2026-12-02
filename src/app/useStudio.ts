import { useState, useEffect, useRef, useMemo } from "react";
import type {
  StudioDocument,
  WorkspaceTab,
  Recipe,
  FiringResult,
  PrintRun,
  PrintRunRecord,
  PrintArtifact,
} from "@/shared/types";
import { loadDocument, saveDocument } from "@/shared/storage";
import { copyRecipe, newId } from "@/shared/document";
import { compactRun } from "@/features/print/lib/simulate";
import {
  evaluateRecipe,
  pinComparison,
  loadComparison,
  dropComparison,
} from "@/features/firing";
import { collectWork, removeWork, reuseWork } from "@/features/gallery";
export function useStudio() {
  const [document, setDocument] = useState<StudioDocument>(loadDocument);
  const [tab, setTab] = useState<WorkspaceTab>("form");
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<FiringResult | null>(null);
  const [runningResult, setRunningResult] = useState<FiringResult | null>(null);
  const [savingError, setSavingError] = useState<string | null>(null);
  const activeRun = useRef<{ start: number; result: FiringResult } | null>(
    null,
  );
  const prediction = useMemo(
    () => evaluateRecipe(document.recipe),
    [document.recipe],
  );
  useEffect(() => {
    setSavingError(saveDocument(document));
  }, [document]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const run = activeRun.current;
      if (!run) return;
      const next = Math.min(1, (performance.now() - run.start) / 8000);
      if (next >= 1) {
        setResult(run.result);
        setRunningResult(null);
        activeRun.current = null;
        setProgress(null);
      } else setProgress(next);
    }, 80);
    return () => window.clearInterval(timer);
  }, []);
  const changeRecipe = (recipe: Recipe) =>
    setDocument((current) => ({
      ...current,
      // 器形一旦改动，之前移交的打印坯体快照不再对应新轮廓，需重新打印移交
      recipe:
        recipe.form !== current.recipe.form
          ? { ...recipe, print: null }
          : recipe,
    }));
  const start = () => {
    if (activeRun.current) return;
    const frozen = copyRecipe(document.recipe);
    const nextResult = evaluateRecipe(frozen);
    activeRun.current = { start: performance.now(), result: nextResult };
    setResult(null);
    setRunningResult(nextResult);
    setProgress(0);
    setTab("firing");
  };
  const savePrintRun = (run: PrintRun): string => {
    const id = newId();
    const record: PrintRunRecord = {
      id,
      createdAt: new Date().toISOString(),
      name: document.recipe.name || "未命名作品",
      run: compactRun({ ...run, id }),
    };
    setDocument((current) => ({
      ...current,
      printRuns: [record, ...current.printRuns].slice(0, 6),
    }));
    return id;
  };
  const removePrintRun = (id: string) =>
    setDocument((current) => ({
      ...current,
      printRuns: current.printRuns.filter((record) => record.id !== id),
    }));
  const handoffPrint = (artifact: PrintArtifact) => {
    setDocument((current) => ({
      ...current,
      recipe: { ...current.recipe, print: artifact },
    }));
    setTab("glaze");
  };
  return {
    document,
    tab,
    setTab,
    progress,
    result,
    runningResult,
    prediction,
    savingError,
    changeRecipe,
    start,
    pin: () => setDocument(pinComparison),
    load: (recipe: Recipe) =>
      setDocument((current) => loadComparison(current, recipe)),
    drop: (id: string) => setDocument((current) => dropComparison(current, id)),
    collect: () => {
      if (result) setDocument((current) => collectWork(current, result));
    },
    remove: (id: string) => setDocument((current) => removeWork(current, id)),
    reuse: (work: FiringResult) => {
      setDocument((current) => reuseWork(current, work));
      setResult(null);
      setTab("form");
    },
    savePrintRun,
    removePrintRun,
    handoffPrint,
  };
}
