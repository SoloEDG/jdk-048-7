import type { PrintSettings } from "@/shared/types";
import {
  PRINT_PRESETS,
  DRY_CURVE_LABELS,
  bearingFactor,
  DEFAULT_PRINT_SETTINGS,
} from "../model/settings";
import { Gauge, Timer, Droplets, Ruler, Layers3 } from "lucide-react";

function Slider({
  label,
  output,
  min,
  max,
  step,
  value,
  onChange,
  ariaLabel,
}: {
  label: string;
  output: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  ariaLabel?: string;
}) {
  return (
    <label className="field print-field">
      <span className="print-field-label">
        {label}
        <output>{output}</output>
      </span>
      <input
        aria-label={ariaLabel ?? label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function BearingCurve({ settings }: { settings: PrintSettings }) {
  const W = 260;
  const H = 74;
  const pts = Array.from({ length: 41 }, (_, i) => {
    const age = (i / 40) * settings.dryTau * 2.2;
    const k = bearingFactor(age, settings);
    return `${(8 + (i / 40) * (W - 16)).toFixed(1)},${(H - 10 - k * (H - 20)).toFixed(1)}`;
  }).join(" ");
  return (
    <svg className="bearing-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="湿泥承载率随干燥龄期变化曲线">
      <line x1="8" y1={H - 10} x2={W - 8} y2={H - 10} stroke="#d0c9be" />
      <line x1="8" y1="10" x2="8" y2={H - 10} stroke="#d0c9be" />
      <line x1="8" y1={H - 10 - 0.55 * (H - 20)} x2={W - 8} y2={H - 10 - 0.55 * (H - 20)} stroke="#c08a3e" strokeDasharray="4 3" />
      <polyline points={pts} fill="none" stroke="#4f6651" strokeWidth="2.2" />
      <text x={W - 10} y={H - 10 - 0.55 * (H - 20) - 4} textAnchor="end" fontSize="8.5" fill="#9a6b27">
        支撑目标 55%
      </text>
      <text x="10" y="16" fontSize="8.5" fill="#6b6e63">承载率</text>
      <text x={W - 10} y={H - 12} textAnchor="end" fontSize="8.5" fill="#6b6e63">干燥龄期 →</text>
    </svg>
  );
}

export function PrintControls({
  settings,
  onChange,
}: {
  settings: PrintSettings;
  onChange: (patch: Partial<PrintSettings>) => void;
}) {
  return (
    <div className="print-controls">
      <div className="segmented print-presets">
        {PRINT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            title={preset.hint}
            onClick={() =>
              onChange(
                preset.id === "standard"
                  ? { ...DEFAULT_PRINT_SETTINGS }
                  : preset.patch,
              )
            }
          >
            {preset.label}
          </button>
        ))}
      </div>
      <p className="note preset-hint">
        预设用于快速观察典型工艺后果；拖动任意滑块即进入自定义路线。
      </p>

      <div className="print-group">
        <h4><Ruler size={13} /> 泥条与出料</h4>
        <Slider
          label="喷嘴口径"
          output={`${settings.nozzleDiameter.toFixed(1)} mm`}
          min={3}
          max={12}
          step={0.5}
          value={settings.nozzleDiameter}
          onChange={(v) => onChange({ nozzleDiameter: v })}
        />
        <Slider
          label="出料启动滞后"
          output={`${settings.startupLag.toFixed(2)} s`}
          min={0.05}
          max={3}
          step={0.05}
          value={settings.startupLag}
          onChange={(v) => onChange({ startupLag: v })}
        />
        <Slider
          label="行进速度"
          output={`${settings.travelSpeed} mm/s`}
          min={8}
          max={80}
          step={1}
          value={settings.travelSpeed}
          onChange={(v) => onChange({ travelSpeed: v })}
        />
        <Slider
          label="狭口封合驻留"
          output={`${settings.sealDwell.toFixed(2)} s`}
          min={0}
          max={4}
          step={0.1}
          value={settings.sealDwell}
          onChange={(v) => onChange({ sealDwell: v })}
        />
      </div>

      <div className="print-group">
        <h4><Timer size={13} /> 等待与干燥承载</h4>
        <Slider
          label="层间等待"
          output={`${settings.layerWait.toFixed(1)} s`}
          min={0}
          max={30}
          step={0.5}
          value={settings.layerWait}
          onChange={(v) => onChange({ layerWait: v })}
        />
        <Slider
          label="硬化时间常数（干燥快慢）"
          output={`${settings.dryTau} s`}
          min={15}
          max={180}
          step={5}
          value={settings.dryTau}
          onChange={(v) => onChange({ dryTau: v })}
        />
        <label className="field">
          <span className="print-field-label">
            湿泥承载随干燥变化
          </span>
          <select
            aria-label="湿泥承载曲线"
            value={settings.dryCurve}
            onChange={(e) =>
              onChange({ dryCurve: e.target.value as PrintSettings["dryCurve"] })
            }
          >
            {(Object.keys(DRY_CURVE_LABELS) as PrintSettings["dryCurve"][]).map(
              (key) => (
                <option key={key} value={key}>
                  {DRY_CURVE_LABELS[key]}
                </option>
              ),
            )}
          </select>
        </label>
        <BearingCurve settings={settings} />
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={settings.autoSupportWait}
            onChange={(e) => onChange({ autoSupportWait: e.target.checked })}
          />
          <span>
            <Layers3 size={13} />
            允许系统为悬挑段自动追加支撑等待
          </span>
        </label>
      </div>

      <div className="print-group">
        <h4><Droplets size={13} /> 外观区域与接头</h4>
        <Slider
          label="外观区域下限（高度比例）"
          output={`${(settings.appearFrom * 100).toFixed(0)}%`}
          min={0}
          max={0.6}
          step={0.01}
          value={settings.appearFrom}
          onChange={(v) =>
            onChange({ appearFrom: Math.min(v, settings.appearTo - 0.05) })
          }
        />
        <Slider
          label="外观区域上限（高度比例）"
          output={`${(settings.appearTo * 100).toFixed(0)}%`}
          min={0.4}
          max={1}
          step={0.01}
          value={settings.appearTo}
          onChange={(v) =>
            onChange({ appearTo: Math.max(v, settings.appearFrom + 0.05) })
          }
        />
        <Slider
          label="起停接头方位"
          output={`${settings.jointAngleDeg}°`}
          min={0}
          max={360}
          step={5}
          value={settings.jointAngleDeg}
          onChange={(v) => onChange({ jointAngleDeg: v })}
        />
        <p className="note">
          起喷与停喷切换全部安排在外观轮廓之外的径向接头引线上；外观区间只用于圈定可见器壁，接头泥条打印后剥除计入余料。
        </p>
      </div>

      <div className="print-group">
        <h4><Gauge size={13} /> 时间细化</h4>
        <div className="segmented dt-segmented">
          {[
            { dt: 0.2, label: "粗算 0.20s" },
            { dt: 0.1, label: "标准 0.10s" },
            { dt: 0.04, label: "细化 0.04s" },
          ].map((option) => (
            <button
              key={option.dt}
              className={settings.timeDt === option.dt ? "selected" : ""}
              onClick={() => onChange({ timeDt: option.dt })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
