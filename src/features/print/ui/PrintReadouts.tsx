import {
  Check,
  AlertTriangle,
  Scale,
  ShieldCheck,
  Info,
  Clock3,
} from "lucide-react";
import type { PrintRun } from "@/shared/types";
import { massGrams } from "../lib/simulate";

export function PrintMetricsBar({ run }: { run: PrintRun }) {
  const m = run.metrics;
  const chips: { label: string; value: string; tone?: "bad" | "warn" | "ok" }[] = [
    { label: "打印层数", value: `${m.layerCount} 层` },
    { label: "路线时长", value: `${(m.totalDurationSec / 60).toFixed(1)} min` },
    {
      label: "出料总量",
      value: `${massGrams(m.totalExtrudedMm3, run.density).toFixed(0)} g`,
    },
    {
      label: "最薄处",
      value: `${m.minThicknessMm.toFixed(2)} mm`,
      tone: m.minThicknessMm < m.thinLimitMm ? "bad" : "ok",
    },
    {
      label: "最大下垂",
      value: `${m.sagMm.toFixed(2)} mm`,
      tone: m.sagMm > m.sagLimitMm ? "bad" : m.sagMm > m.sagLimitMm * 0.7 ? "warn" : "ok",
    },
    {
      label: "最大瘤突",
      value: `${m.lumpMm.toFixed(2)} mm`,
      tone: m.lumpMm > m.lumpLimitMm ? "bad" : m.lumpMm > m.lumpLimitMm * 0.7 ? "warn" : "ok",
    },
  ];
  return (
    <div className="print-metrics-bar">
      {chips.map((chip) => (
        <div key={chip.label} className={`print-chip ${chip.tone ?? ""}`}>
          <span>{chip.label}</span>
          <strong>{chip.value}</strong>
        </div>
      ))}
    </div>
  );
}

export function BalancePanel({ run }: { run: PrintRun }) {
  const m = run.metrics;
  const totalG = massGrams(m.totalExtrudedMm3, run.density);
  const wallG = massGrams(m.wallMm3, run.density);
  const jointG = massGrams(m.jointMm3, run.density);
  const wallPct = m.totalExtrudedMm3 > 0 ? (m.wallMm3 / m.totalExtrudedMm3) * 100 : 0;
  const jointPct = 100 - wallPct;
  return (
    <div className="balance-panel">
      <div className="balance-equation">
        <div className="balance-term">
          <span>出料总量</span>
          <strong>{totalG.toFixed(1)} g</strong>
          <small>{(m.totalExtrudedMm3 / 1000).toFixed(1)} mL</small>
        </div>
        <span className="balance-op">=</span>
        <div className="balance-term wall">
          <span>落到器身泥量</span>
          <strong>{wallG.toFixed(1)} g</strong>
          <small>器壁环带 + 底封 + 环缝</small>
        </div>
        <span className="balance-op">+</span>
        <div className="balance-term joint">
          <span>接头余料</span>
          <strong>{jointG.toFixed(1)} g</strong>
          <small>圈外引线 / 预挤 / 停喷尾料</small>
        </div>
      </div>
      <div className="balance-bar" aria-hidden>
        <i style={{ width: `${wallPct}%` }} className="wall-bar" />
        <i style={{ width: `${jointPct}%` }} className="joint-bar" />
      </div>
      <p className="note balance-check-line">
        <Scale size={13} />
        收支闭合差 {(m.balanceError * 100).toFixed(2)}%（时间步积分）；密度按
        {run.clay === "porcelain" ? " 高白瓷 2.35" : " 砂质陶 2.10"} g/cm³ 换算。
      </p>

      <div className="refine-card">
        <h4><Clock3 size={14} /> 时间细化与误差说明</h4>
        <p>{m.refinementNote}</p>
        <div className="refine-values">
          <span>
            最薄处 <strong>{m.minThicknessMm.toFixed(2)} ± {m.thicknessErrorMm.toFixed(2)} mm</strong>
          </span>
          <span>
            下垂量 <strong>{m.sagMm.toFixed(2)} ± {m.sagErrorMm.toFixed(2)} mm</strong>
          </span>
        </div>
        <p className="note">
          误差为时间离散收敛估计（粗步长与半步步长结果之差 ×1.2），不含泥料流变与喷嘴机械误差；位置由分段几何直接确定。
        </p>
      </div>

      <div className="check-list">
        <h4><ShieldCheck size={14} /> 可打印性核对</h4>
        {run.checks.map((check) => (
          <div key={check.id} className={`check-row ${check.pass ? "pass" : "fail"}`}>
            {check.pass ? <Check size={15} /> : <AlertTriangle size={15} />}
            <div>
              <strong>{check.label}</strong>
              <p>{check.detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DiagnosisPanel({ run }: { run: PrintRun }) {
  const supportSegs = run.segments.filter((s) => s.kind === "supportWait");
  const failedChecks = run.checks.filter((c) => !c.pass);
  return (
    <div className="diagnosis-panel">
      <div className="route-explain">
        <h4><Info size={14} /> 路线如何保住连续内腔</h4>
        <p>
          每一层都是一条完整的 360° 泥环并带环端搭接；底足另有
          {run.metrics.bottomRingCount} 道同心封底环补实器底。每个环的起喷与停喷都发生在
          <strong>外观轮廓之外</strong>的径向接头站（距壁中线 {run.jointOutset.toFixed(1)} mm，
          位于泥条外表面之外），经引入/引出泥条与壁环衔接；移位只在外侧接头站之间进行，
          不穿过内腔。外观区间（高度 {(run.appearance.from * run.formHeight).toFixed(0)}–
          {(run.appearance.to * run.formHeight).toFixed(0)} mm）内的器壁只保留闭合环缝。
        </p>
      </div>

      <div className="support-list">
        <h4>
          <Clock3 size={14} /> 为支撑增加的等待
          <em>共 {supportSegs.length} 段 · {run.metrics.supportWaitTotalSec.toFixed(1)} s</em>
        </h4>
        {supportSegs.length === 0 ? (
          <p className="note">
            {run.settings.autoSupportWait
              ? "当前参数下悬挑段的下层承载已足够，系统未追加等待。"
              : "自动支撑等待已关闭；悬挑段仅依靠基础层间等待，下垂风险见核对清单。"}
          </p>
        ) : (
          supportSegs.map((seg) => (
            <div key={seg.id} className="support-row">
              <strong>{seg.title}</strong>
              <p>{seg.detail}</p>
            </div>
          ))
        )}
      </div>

      {failedChecks.length > 0 && (
        <div className="failure-box">
          <h4><AlertTriangle size={15} /> 本路线判定失败 · 实际坯体将保留</h4>
          {run.failureReasons.map((reason, i) => (
            <p key={i}>{reason}</p>
          ))}
          <p className="note">
            调整口径、速度、封合驻留或干燥等待后重新生成；保存打印记录可保留这次失败的实际变形坯体供查看。
          </p>
        </div>
      )}

      <p className="note model-note">
        工坊使用简化湿泥挤出模型：出料按一阶滞后积分，泥条截面随填充率变化，
        下垂由径向悬挑、行进速度因子与泥条龄期承载共同决定，瘤突由封合驻留超量体积估算。
        数值用于工艺关系演示，不替代真实打印机标定。
      </p>
    </div>
  );
}
