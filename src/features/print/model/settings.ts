import type { PrintSettings } from "@/shared/types";
import { clamp } from "@/shared/document";

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  nozzleDiameter: 4.5,
  startupLag: 0.35,
  travelSpeed: 30,
  layerWait: 4,
  dryTau: 45,
  dryCurve: "exponential",
  appearFrom: 0.1,
  appearTo: 0.93,
  jointAngleDeg: 180,
  sealDwell: 0.7,
  timeDt: 0.1,
  autoSupportWait: true,
};

export interface PrintPreset {
  id: string;
  label: string;
  hint: string;
  patch: Partial<PrintSettings>;
}

export const PRINT_PRESETS: PrintPreset[] = [
  {
    id: "standard",
    label: "标准稳打",
    hint: "默认口径与等待，路线自动补偿启动滞后",
    patch: {},
  },
  {
    id: "fast",
    label: "高速越悬空",
    hint: "行进过快、等待不足，观察收颈段下垂",
    patch: {
      nozzleDiameter: 4.5,
      startupLag: 0.2,
      travelSpeed: 68,
      layerWait: 1,
      dryTau: 45,
      dryCurve: "exponential",
      sealDwell: 0.5,
      autoSupportWait: false,
    },
  },
  {
    id: "seal",
    label: "久驻封口",
    hint: "狭口封合停留过久，环缝堆出瘤突",
    patch: {
      nozzleDiameter: 4.5,
      startupLag: 0.35,
      travelSpeed: 26,
      layerWait: 3,
      dryTau: 45,
      dryCurve: "exponential",
      sealDwell: 2.6,
      autoSupportWait: true,
    },
  },
  {
    id: "careful",
    label: "慢速支撑",
    hint: "降速并加长层间等待，让下层先承载",
    patch: {
      nozzleDiameter: 4.5,
      startupLag: 0.3,
      travelSpeed: 16,
      layerWait: 8,
      dryTau: 30,
      dryCurve: "exponential",
      sealDwell: 0.5,
      autoSupportWait: true,
    },
  },
];

export function getPrintSettings(
  settings: Partial<PrintSettings> | undefined,
): PrintSettings {
  return { ...DEFAULT_PRINT_SETTINGS, ...(settings ?? {}) };
}

/**
 * 湿泥承载率 0..1：泥条龄期越长、越干燥，承载能力越强。
 * tau 为硬化时间常数（秒），曲线形态对应不同干燥条件。
 */
export function bearingFactor(ageSec: number, s: PrintSettings): number {
  const age = Math.max(0, ageSec);
  const tau = Math.max(5, s.dryTau);
  switch (s.dryCurve) {
    case "linear":
      // 匀速失水：约 1.6τ 达到全承载
      return clamp(age / (1.6 * tau), 0, 1);
    case "crust":
      // 快速结皮：初期表面迅速变硬，后期趋缓
      return clamp(
        1 - Math.exp(-Math.pow(age / (0.55 * tau), 1.5)),
        0,
        1,
      );
    case "exponential":
    default:
      return clamp(1 - Math.exp(-age / tau), 0, 1);
  }
}

/** 反解达到目标承载率所需龄期（秒） */
export function ageForBearing(target: number, s: PrintSettings): number {
  const k = clamp(target, 0.02, 0.98);
  const tau = Math.max(5, s.dryTau);
  switch (s.dryCurve) {
    case "linear":
      return 1.6 * tau * k;
    case "crust":
      return 0.55 * tau * Math.pow(-Math.log(1 - k), 1 / 1.5);
    case "exponential":
    default:
      return -tau * Math.log(1 - k);
  }
}

export const DRY_CURVE_LABELS: Record<PrintSettings["dryCurve"], string> = {
  exponential: "指数硬化 · 阴干",
  linear: "线性硬化 · 匀速失水",
  crust: "快速结皮 · 通风",
};

export function formatSeconds(sec: number): string {
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60);
  const rest = sec - m * 60;
  return `${m} 分 ${rest.toFixed(0)} s`;
}
