import { useEffect, useMemo, useRef, useState } from "react";
import {
  Printer,
  Save,
  ArrowRight,
  Undo2,
  SlidersHorizontal,
  ListOrdered,
  Scale,
  Stethoscope,
  AlertTriangle,
} from "lucide-react";
import type {
  PrintArtifact,
  PrintRun,
  PrintRunRecord,
  Recipe,
} from "@/shared/types";
import { getPrintSettings } from "../model/settings";
import { simulatePrint, toPrintArtifact } from "../lib/simulate";
import { PrintScene, type PrintSceneHandle } from "./PrintScene";
import { RouteMap } from "./RouteMap";
import { PrintControls } from "./PrintControls";
import { SegmentReview, TransportBar } from "./SegmentReview";
import { BalancePanel, DiagnosisPanel, PrintMetricsBar } from "./PrintReadouts";
import { PrintRecords } from "./PrintRecords";

type TabId = "params" | "segments" | "balance" | "diagnosis";

const TABS: { id: TabId; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "params", label: "参数设置", icon: SlidersHorizontal },
  { id: "segments", label: "逐段回看", icon: ListOrdered },
  { id: "balance", label: "物料核对", icon: Scale },
  { id: "diagnosis", label: "路线诊断", icon: Stethoscope },
];

/** 滑块拖动时节流重建 Three 场景，面板读数仍用即时结果 */
function useThrottledValue<T>(value: T, ms: number): T {
  const [throttled, setThrottled] = useState(value);
  const latest = useRef(value);
  const lastFlush = useRef(0);
  useEffect(() => {
    latest.current = value;
    const now = performance.now();
    const wait = ms - (now - lastFlush.current);
    if (wait <= 0) {
      lastFlush.current = now;
      setThrottled(value);
      return;
    }
    const timer = window.setTimeout(() => {
      lastFlush.current = performance.now();
      setThrottled(latest.current);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return throttled;
}

export function PrintWorkspace({
  recipe,
  onChangeRecipe,
  records,
  onSaveRun,
  onRemoveRun,
  onHandoff,
}: {
  recipe: Recipe;
  onChangeRecipe: (recipe: Recipe) => void;
  records: PrintRunRecord[];
  onSaveRun: (run: PrintRun) => string;
  onRemoveRun: (id: string) => void;
  onHandoff: (artifact: PrintArtifact) => void;
}) {
  const [tab, setTab] = useState<TabId>("params");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(180);
  const [hudTime, setHudTime] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);

  const sceneRef = useRef<PrintSceneHandle>(null);
  const timeRef = useRef(0);
  const focusRef = useRef<string | null>(null);

  const settings = useMemo(
    () => getPrintSettings(recipe.printSettings),
    [recipe.printSettings],
  );
  const liveRun = useMemo(
    () => simulatePrint(recipe.form, settings, recipe.name),
    [recipe.form, settings, recipe.name],
  );

  const reviewRecord = records.find((r) => r.id === reviewId) ?? null;
  const activeRun = reviewRecord?.run ?? liveRun;
  const sceneRun = useThrottledValue(activeRun, 140);

  const updateFocus = (id: string | null) => {
    focusRef.current = id;
    setFocusId(id);
    sceneRef.current?.setFocus(id);
  };

  const resetPlayer = () => {
    setPlaying(false);
    timeRef.current = 0;
    setHudTime(0);
    focusRef.current = null;
    setFocusId(null);
    sceneRef.current?.setFocus(null);
    sceneRef.current?.setTime(null);
  };

  // 切换到另一条路线/记录时回到完整预览
  useEffect(() => {
    resetPlayer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneRun.id]);

  // 播放时钟：直接驱动 Three 场景，HUD 以 10Hz 刷新
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let hudAcc = 0;
    const total = sceneRun.metrics.totalDurationSec;
    const tick = (now: number) => {
      const dtReal = Math.min(0.05, (now - last) / 1000);
      last = now;
      timeRef.current += dtReal * rate;
      if (timeRef.current >= total) {
        timeRef.current = total;
        sceneRef.current?.setTime(total);
        setHudTime(total);
        const lastSeg = sceneRun.segments[sceneRun.segments.length - 1];
        if (lastSeg) updateFocus(lastSeg.id);
        setPlaying(false);
        return;
      }
      sceneRef.current?.setTime(timeRef.current);
      hudAcc += dtReal;
      if (hudAcc >= 0.1) {
        hudAcc = 0;
        setHudTime(timeRef.current);
      }
      const seg = sceneRun.segments.find(
        (s) => timeRef.current >= s.tStart && timeRef.current < s.tEnd,
      );
      if (seg && seg.id !== focusRef.current) updateFocus(seg.id);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, rate, sceneRun]);

  const seekToSegment = (id: string) => {
    const seg = sceneRun.segments.find((s) => s.id === id);
    if (!seg) return;
    setPlaying(false);
    const t = seg.tStart + 0.001;
    timeRef.current = t;
    setHudTime(t);
    updateFocus(seg.id);
    sceneRef.current?.setTime(t);
  };

  const handleSeek = (t: number | null) => {
    if (t === null) {
      resetPlayer();
      return;
    }
    setPlaying(false);
    timeRef.current = t;
    setHudTime(t);
    sceneRef.current?.setTime(t);
    const seg = sceneRun.segments.find(
      (s) => t >= s.tStart && t < s.tEnd,
    );
    updateFocus(seg?.id ?? null);
  };

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (timeRef.current >= sceneRun.metrics.totalDurationSec - 0.05) {
      timeRef.current = 0;
      setHudTime(0);
    }
    if (timeRef.current <= 0.001) sceneRef.current?.setTime(0);
    setTab("segments");
    setPlaying(true);
  };

  const handleStep = (dir: -1 | 1) => {
    const segs = sceneRun.segments;
    const idx = segs.findIndex((s) => s.id === focusRef.current);
    const base = idx < 0 ? 0 : idx;
    const target = segs[Math.max(0, Math.min(segs.length - 1, base + dir))];
    if (target) seekToSegment(target.id);
  };

  const updateSettings = (patch: Partial<typeof settings>) => {
    setReviewId(null);
    onChangeRecipe({ ...recipe, printSettings: { ...settings, ...patch } });
  };

  const handleSave = () => {
    const id = onSaveRun(liveRun);
    setReviewId(id);
    setTab("segments");
  };

  const handleReviewRecord = (record: PrintRunRecord) => {
    setReviewId(record.id);
    setTab("segments");
  };

  const handleHandoff = () => {
    onHandoff(toPrintArtifact(liveRun));
  };

  const shownRun = activeRun;

  return (
    <div className="print-workspace">
      <div className="print-grid">
        <div className="print-stage-column">
          <div className="print-stage-card">
            <div className="print-stage-head">
              <div className="print-stage-title">
                <Printer size={16} />
                <span>湿泥路线预览 · 每段都是真实泥条</span>
                <span className={`run-status ${shownRun.status}`}>
                  {shownRun.status === "success" ? "可打印" : "存在失败项"}
                </span>
              </div>
              <div className="print-inline-legend">
                <span><i style={{ background: "#b9825d" }} />器壁泥条</span>
                <span><i style={{ background: "#9c8468" }} />接头余料</span>
                <span><i style={{ background: "#7d8471" }} />停喷移位</span>
                <span><i style={{ background: "#c08a3e" }} />支撑等待</span>
              </div>
            </div>
            <PrintScene ref={sceneRef} run={sceneRun} form={recipe.form} />
            <TransportBar
              playing={playing}
              time={hudTime}
              total={sceneRun.metrics.totalDurationSec}
              rate={rate}
              focusId={focusId}
              segments={sceneRun.segments}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onStep={handleStep}
              onRate={setRate}
            />
            <PrintMetricsBar run={shownRun} />
          </div>
          <RouteMap run={shownRun} form={recipe.form} />
        </div>

        <aside className="print-side">
          <div className="segmented print-tabs" role="tablist">
            {TABS.map((item) => (
              <button
                key={item.id}
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? "selected" : ""}
                onClick={() => setTab(item.id)}
              >
                <item.icon size={14} />
                {item.label}
              </button>
            ))}
          </div>
          <div className="print-tab-body">
            {tab === "params" && (
              <PrintControls settings={settings} onChange={updateSettings} />
            )}
            {tab === "segments" && (
              <SegmentReview
                run={shownRun}
                focusId={focusId}
                onFocus={(id) => {
                  setTab("segments");
                  seekToSegment(id);
                }}
              />
            )}
            {tab === "balance" && <BalancePanel run={shownRun} />}
            {tab === "diagnosis" && <DiagnosisPanel run={shownRun} />}
          </div>
          <div className="print-action-bar">
            {reviewRecord ? (
              <div className="review-banner">
                <span>
                  正在回看已保存记录「{reviewRecord.name}」·{" "}
                  {reviewRecord.run.status === "success" ? "成功路线" : "失败坯体"}
                </span>
                <button className="secondary" onClick={() => setReviewId(null)}>
                  <Undo2 size={15} />
                  返回当前方案
                </button>
              </div>
            ) : (
              <>
                <button className="secondary" onClick={handleSave}>
                  <Save size={16} />
                  保存打印记录
                </button>
                {liveRun.status !== "success" && (
                  <p className="action-warn">
                    <AlertTriangle size={13} />
                    路线未通过核对，保存可保留失败坯体；调整参数后再移交。
                  </p>
                )}
                <button
                  className="primary"
                  disabled={liveRun.status !== "success"}
                  onClick={handleHandoff}
                  title={
                    liveRun.status === "success"
                      ? "把带真实层纹的湿泥坯体送入釉料叠涂"
                      : "当前路线存在下垂/堆瘤/断腔等问题"
                  }
                >
                  成功件送入施釉与烧成
                  <ArrowRight size={16} />
                </button>
              </>
            )}
          </div>
        </aside>
      </div>

      <PrintRecords
        records={records}
        activeId={reviewId}
        onReview={handleReviewRecord}
        onDelete={(id) => {
          if (reviewId === id) setReviewId(null);
          onRemoveRun(id);
        }}
      />
    </div>
  );
}
