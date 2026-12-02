import { useEffect, useRef } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Square,
  ChevronRight,
} from "lucide-react";
import type { PrintRun, PrintSegment } from "@/shared/types";
import { formatSeconds } from "../model/settings";

const KIND_TAG: Record<PrintSegment["kind"], string> = {
  home: "就位/回零",
  travel: "停喷移位",
  prime: "起喷预挤",
  leadIn: "接头引入",
  wall: "器壁泥条",
  seal: "封合驻留",
  leadOut: "接头引出",
  wait: "层间等待",
  supportWait: "支撑加等",
};

function SegmentDetail({ seg }: { seg: PrintSegment }) {
  return (
    <div className="segment-detail">
      <div className="segment-detail-head">
        <strong>
          #{seg.ordinal + 1} · {seg.title}
        </strong>
        <span className={`flow-badge ${seg.extrudeCommand ? "on" : "off"}`}>
          {seg.extrudeCommand ? "● 开喷挤泥" : "○ 停喷移位/等待"}
        </span>
      </div>
      <p>{seg.detail ?? seg.note ?? "该段为路线衔接动作。"}</p>
      <dl className="segment-detail-grid">
        <div>
          <dt>时间区间</dt>
          <dd>
            {seg.tStart.toFixed(1)} – {seg.tEnd.toFixed(1)} s
          </dd>
        </div>
        <div>
          <dt>时长</dt>
          <dd>{formatSeconds(seg.duration)}</dd>
        </div>
        <div>
          <dt>路径长度</dt>
          <dd>{seg.length > 0 ? `${seg.length.toFixed(1)} mm` : "原位驻留"}</dd>
        </div>
        <div>
          <dt>速度</dt>
          <dd>{seg.speed > 0 ? `${seg.speed.toFixed(0)} mm/s` : "静止"}</dd>
        </div>
        <div>
          <dt>本段出料</dt>
          <dd>{(seg.volumeMm3 / 1000).toFixed(3)} mL</dd>
        </div>
        {typeof seg.minFill === "number" && (
          <div>
            <dt>最低填充率</dt>
            <dd>{(seg.minFill * 100).toFixed(0)}%</dd>
          </div>
        )}
        {typeof seg.lumpMm === "number" && (
          <div>
            <dt>封合瘤突</dt>
            <dd className={seg.lumpMm > 2 ? "risk-text" : ""}>
              {seg.lumpMm.toFixed(2)} mm
            </dd>
          </div>
        )}
        {typeof seg.sagMm === "number" && seg.sagMm > 0.05 && (
          <div>
            <dt>本层下垂</dt>
            <dd className={seg.sagMm > 2 ? "risk-text" : ""}>
              {seg.sagMm.toFixed(2)} mm
            </dd>
          </div>
        )}
        {seg.supportAdded && (
          <div>
            <dt>支撑追加</dt>
            <dd className="support-text">+{seg.supportAdded.toFixed(1)} s</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function TransportBar({
  playing,
  time,
  total,
  rate,
  focusId,
  segments,
  onTogglePlay,
  onSeek,
  onStep,
  onRate,
}: {
  playing: boolean;
  time: number;
  total: number;
  rate: number;
  focusId: string | null;
  segments: PrintSegment[];
  onTogglePlay: () => void;
  onSeek: (t: number | null) => void;
  onStep: (dir: -1 | 1) => void;
  onRate: (rate: number) => void;
}) {
  const currentIndex = Math.max(
    0,
    segments.findIndex((s) => s.id === focusId),
  );
  return (
    <div className="print-transport">
      <button
        className="transport-btn"
        aria-label={playing ? "暂停回放" : "播放打印过程"}
        onClick={onTogglePlay}
      >
        {playing ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <button
        className="transport-btn"
        aria-label="上一段"
        onClick={() => onStep(-1)}
        disabled={currentIndex === 0 && time <= 0.01}
      >
        <SkipBack size={16} />
      </button>
      <button
        className="transport-btn"
        aria-label="下一段"
        onClick={() => onStep(1)}
      >
        <SkipForward size={16} />
      </button>
      <input
        className="transport-scrub"
        aria-label="打印时间轴"
        type="range"
        min={0}
        max={total}
        step={0.1}
        value={Math.min(time, total)}
        onChange={(e) => onSeek(Number(e.target.value))}
      />
      <span className="transport-time">
        {time.toFixed(0)} / {total.toFixed(0)} s
      </span>
      <div className="rate-segmented" aria-label="回放倍速">
        {[60, 180, 360].map((r) => (
          <button
            key={r}
            className={rate === r ? "selected" : ""}
            onClick={() => onRate(r)}
          >
            {r}×
          </button>
        ))}
      </div>
      <button
        className="transport-btn"
        aria-label="回到完整路线预览"
        title="回到完整路线预览"
        onClick={() => onSeek(null)}
      >
        <Square size={13} />
      </button>
    </div>
  );
}

export function SegmentReview({
  run,
  focusId,
  onFocus,
}: {
  run: PrintRun;
  focusId: string | null;
  onFocus: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const focused =
    run.segments.find((s) => s.id === focusId) ?? run.segments[0];

  useEffect(() => {
    if (!focusId) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-seg-id="${focusId}"]`,
    );
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusId]);

  return (
    <div className="segment-review">
      <SegmentDetail seg={focused} />
      <div className="segment-list-head">
        <h4>路线分段 · {run.segments.length} 段</h4>
        <span>点击任一段回看停喷与移位的衔接</span>
      </div>
      <div className="segment-list" ref={listRef}>
        {run.segments.map((seg) => {
          const active = seg.id === focused.id;
          const risk =
            (seg.lumpMm ?? 0) > run.metrics.lumpLimitMm * 0.7 ||
            (seg.sagMm ?? 0) > run.metrics.sagLimitMm * 0.7;
          return (
            <button
              key={seg.id}
              data-seg-id={seg.id}
              className={`segment-row ${active ? "active" : ""} ${
                risk ? "risk" : ""
              }`}
              onClick={() => onFocus(seg.id)}
            >
              <span className="segment-ord">{seg.ordinal + 1}</span>
              <span
                className="segment-dot"
                style={{
                  background: seg.extrudeCommand
                    ? seg.kind === "supportWait"
                      ? "#c08a3e"
                      : "#b06a48"
                    : seg.kind === "supportWait"
                      ? "#c08a3e"
                      : "#8d9283",
                }}
              />
              <span className="segment-text">
                <strong>{seg.title}</strong>
                <small>
                  {KIND_TAG[seg.kind]} · {seg.tStart.toFixed(0)}–
                  {seg.tEnd.toFixed(0)}s
                  {seg.supportAdded ? ` · 支撑 +${seg.supportAdded.toFixed(1)}s` : ""}
                </small>
              </span>
              {risk && <span className="risk-flag">风险</span>}
              <ChevronRight size={14} className="segment-chevron" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
