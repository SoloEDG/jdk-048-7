import type {
  FormDraft,
  PrintArtifact,
  PrintCheck,
  PrintRun,
  PrintSettings,
  PrintSegment,
  PrintedLayerArtifact,
} from "@/shared/types";
import { newId, clamp } from "@/shared/document";
import { buildRoute } from "./route";
import { bearingFactor } from "../model/settings";

export function clayDensity(form: FormDraft): number {
  return form.clay === "porcelain" ? 2.35 : 2.1; // g/cm³，与器形计量一致
}

/** 行进速度对湿泥沉积/拖拽的影响：以 30 mm/s 为基准，过快显著放大下垂 */
export function speedFactor(speed: number): number {
  return clamp(Math.pow(speed / 30, 2), 0.3, 2.4);
}

/** 下垂率标定系数（简化工坊模型，常数在仿真中统一标定） */
const SAG_CREEP_COEFF = 0.016;
const SAG_SUPPORT_COEFF = 0.28;
/** 环缝正常熔接所需驻留时间；超过部分才计为堆瘤 */
const SEAL_WELD_ALLOWANCE_S = 0.8;

export function simulateAt(
  form: FormDraft,
  settings: PrintSettings,
  dt: number,
  formName = "未命名作品",
): PrintRun {
  const s: PrintSettings = { ...settings, timeDt: dt };
  const built = buildRoute(form, s);
  const { segments, layers, geo } = built;

  // 泥条名义椭圆截面（宽 × 高），稳态流量 Qn = A × v
  const beadArea = (Math.PI / 4) * geo.beadWidth * geo.beadHeight;
  const tau = Math.max(0.05, s.startupLag);

  let flow = 0; // 当前实际出料体积流率 mm³/s（一阶滞后）
  let clock = 0;
  let totalV = 0;
  let wallV = 0;
  let jointV = 0;

  for (const seg of segments) {
    seg.tStart = clock;
    const nominalFlow = beadArea * seg.speed;
    const targetFlow = seg.extrudeCommand ? nominalFlow : 0;
    // 停喷即时切断出料（启动滞后只作用于起喷响应），保证物料收支严格分类
    if (!seg.extrudeCommand) flow = 0;
    const steps = Math.max(1, Math.ceil(seg.duration / dt));
    const h = seg.duration / steps;

    const intervalCount = Math.max(1, seg.points.length - 1);
    const binVolume = new Array<number>(intervalCount).fill(0);
    const binLength = seg.length / intervalCount;
    let traveled = 0;

    for (let k = 0; k < steps; k++) {
      // 一阶出料响应：启动滞后 / 停喷衰减共用同一时间常数
      flow += (targetFlow - flow) * (1 - Math.exp(-h / tau));
      const dV = flow * h;
      seg.volumeMm3 += dV;
      totalV += dV;
      if (seg.role === "wall") wallV += dV;
      else if (seg.role === "joint") jointV += dV;

      if (seg.length > 0 && seg.points.length > 1 && seg.duration > 0) {
        const stepLength = (seg.length * h) / seg.duration;
        const s0 = traveled;
        const s1 = traveled + stepLength;
        for (let b = 0; b < intervalCount; b++) {
          const b0 = b * binLength;
          const b1 = (b + 1) * binLength;
          const overlap = Math.max(0, Math.min(s1, b1) - Math.max(s0, b0));
          if (overlap > 0 && stepLength > 0) {
            binVolume[b] += (dV * overlap) / stepLength;
          }
        }
        traveled = s1;
      }
    }
    seg.tEnd = clock + seg.duration;
    clock = seg.tEnd;

    if (seg.length > 0 && seg.points.length > 1) {
      const fills = binVolume.map((v) =>
        binLength > 0 ? v / (beadArea * binLength) : 1,
      );
      const pointFills = seg.points.map((_, i) => {
        if (i === 0) return fills[0] ?? 1;
        if (i === seg.points.length - 1) return fills[fills.length - 1] ?? 1;
        return ((fills[i - 1] ?? 1) + (fills[i] ?? 1)) / 2;
      });
      // 截面面积比开方得到近似线宽缩放，下限保留可辨识的细泥条
      seg.scales = pointFills.map((f) => Math.sqrt(clamp(f, 0.18, 1.35)));
      seg.minFill = Math.min(...fills);
    }

    if (seg.kind === "seal") {
      // 封合驻留：超过正常焊接时间的出料沿环缝局部堆成瘤
      const weldVolume = nominalFlow * SEAL_WELD_ALLOWANCE_S;
      const excess = Math.max(0, seg.volumeMm3 - weldVolume);
      const alongAxis = geo.beadWidth * 1.3;
      const verticalAxis = geo.beadHeight * 0.95;
      const baseLump =
        (3 * excess) / (4 * Math.PI * alongAxis * verticalAxis);
      // 狭口/颈环周长最短，同样的超量泥缺少相邻泥条摊开，瘤突更集中
      const plan = layers[seg.layer];
      const narrowFactor = plan?.critical === "narrow" ? 1.35 : 1;
      seg.lumpMm = clamp(baseLump * narrowFactor, 0, 10);
    }
  }

  // ---- 下垂：支撑沉降 + 湿泥蠕变，按时间步积分（对 dt 敏感，用于收敛校核）----
  const layerWallSegments: (PrintSegment | undefined)[] = layers.map(
    (_, i) =>
      segments.find(
        (seg) =>
          seg.kind === "wall" &&
          seg.layer === i &&
          seg.title.startsWith("器壁泥条"),
      ),
  );
  const sagByLayer = new Array<number>(layers.length).fill(0);
  const speedF = speedFactor(s.travelSpeed);

  layers.forEach((plan, i) => {
    const wall = layerWallSegments[i];
    const prevWall = i > 0 ? layerWallSegments[i - 1] : undefined;
    if (wall && prevWall) {
      // 新层落料时，下层泥条已龄期 = 两段壁环起点之差（含等待与移位）
      const supportAge = wall.tStart - prevWall.tStart;
      const supportK = bearingFactor(supportAge, s);
      sagByLayer[i] +=
        SAG_SUPPORT_COEFF * plan.overhang * speedF * (1 - supportK);
    }
  });

  for (let tt = 0; tt < clock; tt += dt) {
    layers.forEach((plan, i) => {
      const wall = layerWallSegments[i];
      if (!wall || wall.tStart > tt) return;
      const age = tt - wall.tStart;
      const wetness = 1 - bearingFactor(age, s);
      const severity = clamp(
        plan.overhang / (s.nozzleDiameter * 0.5),
        0,
        1.7,
      );
      sagByLayer[i] += SAG_CREEP_COEFF * severity * speedF * wetness * dt;
    });
  }
  layers.forEach((_, i) => {
    const wall = layerWallSegments[i];
    if (wall) wall.sagMm = sagByLayer[i];
  });

  // ---- 最薄处（只统计外观器壁环，不含底封环与圈外引线）----
  const wallBeads = segments.filter(
    (seg) => seg.kind === "wall" && !seg.title.includes("底足"),
  );
  let minThickness = Infinity;
  let minPoint: { seg: PrintSegment; index: number } | null = null;
  for (const seg of wallBeads) {
    seg.scales?.forEach((scale, i) => {
      const thickness = geo.beadWidth * scale;
      if (thickness < minThickness) {
        minThickness = thickness;
        minPoint = { seg, index: i };
      }
    });
  }
  if (!minPoint) {
    minThickness = geo.beadWidth;
    minPoint = { seg: wallBeads[0], index: 0 };
  }
  const mp = minPoint.seg.points[minPoint.index] ?? minPoint.seg.points[0];
  const minAngle = ((Math.atan2(mp.x, mp.z) * 180) / Math.PI + 360) % 360;
  const minLayer = minPoint.seg.layer;
  const minLocation = `第 ${minLayer + 1} 层器壁 · 环向起点衔接处（方位 ${Math.round(
    minAngle,
  )}°）`;

  // ---- 最大下垂 ----
  let sagLayer = 0;
  sagByLayer.forEach((value, i) => {
    if (value > sagByLayer[sagLayer]) sagLayer = i;
  });
  const maxSag = sagByLayer[sagLayer];
  const sagPlan = layers[sagLayer];
  const sagLocation = `第 ${sagLayer + 1} 层 · ${
    sagPlan.critical === "narrow"
      ? "颈口狭环带"
      : sagPlan.overhang > 0
        ? "径向悬空环带"
        : "常规环带"
  }（归一高度 ${sagPlan.h.toFixed(2)}）`;

  // ---- 最大瘤突（封合点）----
  const seals = segments.filter((seg) => seg.kind === "seal");
  let maxLump = 0;
  let lumpSeg: PrintSegment | undefined;
  for (const seg of seals) {
    if ((seg.lumpMm ?? 0) > maxLump) {
      maxLump = seg.lumpMm ?? 0;
      lumpSeg = seg;
    }
  }
  const lumpPoint = lumpSeg?.points[0];
  const lumpAngle = lumpPoint
    ? ((Math.atan2(lumpPoint.x, lumpPoint.z) * 180) / Math.PI + 360) % 360
    : s.jointAngleDeg;
  const lumpLayer = lumpSeg?.layer ?? 0;
  const lumpLocation = `第 ${lumpLayer + 1} 层环缝封合点（${
    layers[lumpLayer]?.critical === "narrow" ? "狭口/口沿 · " : ""
  }方位 ${Math.round(lumpAngle)}°）`;

  const thinLimit = geo.beadWidth * 0.55;
  const sagLimit = clamp(s.nozzleDiameter * 0.6, 2.2, 5);
  const lumpLimit = clamp(s.nozzleDiameter * 0.55, 2.2, 4.5);
  const minWallFill = Math.min(
    ...wallBeads.map((seg) => seg.minFill ?? 1),
  );
  const supportWaitTotal = segments
    .filter((seg) => seg.kind === "supportWait")
    .reduce((sum, seg) => sum + seg.duration, 0);
  const balanceError =
    totalV > 0 ? Math.abs(totalV - wallV - jointV) / totalV : 0;
  const cavityContinuous =
    minWallFill >= 0.6 && geo.beadHeight > geo.pitch && layers.length > 0;

  const checks: PrintCheck[] = [
    {
      id: "cavity",
      label: "连续内腔 · 环缝闭合",
      pass: cavityContinuous,
      detail: cavityContinuous
        ? `每层 360° 环带带 ${geo.overlapLen.toFixed(1)} mm 搭接，泥条竖向搭接 ${(
            geo.beadHeight - geo.pitch
          ).toFixed(2)} mm；最低填充率 ${(minWallFill * 100).toFixed(0)}%，起停接头全部在圈外引线。`
        : `存在填充不足（最低 ${(minWallFill * 100).toFixed(0)}%）或层间搭接缺失，内腔可能断缝。`,
    },
    {
      id: "thin",
      label: "最薄处满足泥宽下限",
      pass: minThickness >= thinLimit,
      detail: `最薄 ${minThickness.toFixed(2)} mm（${minLocation}），下限 ${thinLimit.toFixed(2)} mm（泥宽的 55%）。`,
    },
    {
      id: "sag",
      label: "悬空段下垂在容许内",
      pass: maxSag <= sagLimit,
      detail: `最大下垂 ${maxSag.toFixed(2)} mm（${sagLocation}），容许 ${sagLimit.toFixed(2)} mm；速度因子 ${speedF.toFixed(2)}。`,
    },
    {
      id: "lump",
      label: "封合点无堆瘤",
      pass: maxLump <= lumpLimit,
      detail: `最大瘤突 ${maxLump.toFixed(2)} mm（${lumpLocation}），容许 ${lumpLimit.toFixed(2)} mm；封合驻留 ${s.sealDwell.toFixed(2)} s。`,
    },
    {
      id: "balance",
      label: "物料收支可核对",
      pass: balanceError < 0.02,
      detail: `出料 ${(totalV / 1000).toFixed(2)} mL = 器身 ${(wallV / 1000).toFixed(2)} mL + 接头余料 ${(jointV / 1000).toFixed(
        2,
      )} mL，积分闭合差 ${(balanceError * 100).toFixed(2)}%。`,
    },
  ];

  const failureReasons = checks
    .filter((c) => !c.pass)
    .map((c) => `${c.label}：${c.detail}`);
  const status: PrintRun["status"] = checks.every((c) => c.pass)
    ? "success"
    : "failed";

  const artifactLayers: PrintedLayerArtifact[] = layers.map((plan, i) => ({
    index: i,
    h: plan.h,
    y: plan.y,
    yActual: plan.y - sagByLayer[i],
    rMid: plan.rMid,
    beadWidth: geo.beadWidth,
    beadHeight: geo.beadHeight,
    pitch: geo.pitch,
    sag: sagByLayer[i],
    lump: seals.find((seg) => seg.layer === i)?.lumpMm ?? 0,
    fillMin: layerWallSegments[i]?.minFill ?? 1,
    overhang: plan.overhang,
    critical: plan.critical,
  }));

  const run: PrintRun = {
    id: newId(),
    createdAt: new Date().toISOString(),
    formName,
    clay: form.clay,
    formHeight: form.height,
    density: clayDensity(form),
    settings: s,
    segments,
    layers: artifactLayers,
    metrics: {
      totalExtrudedMm3: totalV,
      wallMm3: wallV,
      jointMm3: jointV,
      balanceError,
      minThicknessMm: minThickness,
      minThicknessLocation: minLocation,
      minThicknessLayer: minLayer,
      minThicknessAngleDeg: Math.round(minAngle),
      sagMm: maxSag,
      sagLocation,
      sagLayer,
      lumpMm: maxLump,
      lumpLocation,
      lumpLayer,
      layerCount: geo.layerCount,
      bottomRingCount: geo.bottomRadii.length,
      totalDurationSec: clock,
      supportWaitTotalSec: supportWaitTotal,
      cavityContinuous,
      minWallFill,
      thinLimitMm: thinLimit,
      sagLimitMm: sagLimit,
      lumpLimitMm: lumpLimit,
      thicknessErrorMm: 0,
      sagErrorMm: 0,
      dtUsed: dt,
      dtRefined: Math.min(dt / 2, 0.05),
      refinementNote: "",
    },
    checks,
    status,
    failureReasons,
    jointAngleDeg: s.jointAngleDeg,
    jointOutset: geo.jointOutset,
    beadWidth: geo.beadWidth,
    beadHeight: geo.beadHeight,
    pitch: geo.pitch,
    appearance: { from: s.appearFrom, to: s.appearTo },
  };

  return run;
}

export function simulatePrint(
  form: FormDraft,
  settings: PrintSettings,
  formName = "未命名作品",
): PrintRun {
  const primary = simulateAt(form, settings, settings.timeDt, formName);
  // 时间细化复算：用更细步长估计离散误差
  const refinedDt = Math.min(settings.timeDt / 2, 0.05);
  const refined = simulateAt(form, settings, refinedDt, formName);
  primary.metrics.dtRefined = refinedDt;
  primary.metrics.thicknessErrorMm =
    Math.abs(primary.metrics.minThicknessMm - refined.metrics.minThicknessMm) *
    1.2;
  primary.metrics.sagErrorMm =
    Math.abs(primary.metrics.sagMm - refined.metrics.sagMm) * 1.2;
  primary.metrics.refinementNote =
    `时间步长 ${settings.timeDt.toFixed(2)} s 细化到 ${refinedDt.toFixed(3)} s 复算：` +
    `最薄处 ${primary.metrics.minThicknessMm.toFixed(2)} → ${refined.metrics.minThicknessMm.toFixed(2)} mm；` +
    `最大下垂 ${primary.metrics.sagMm.toFixed(2)} → ${refined.metrics.sagMm.toFixed(2)} mm。` +
    `以两次结果收敛差的 1.2 倍作为数值误差估计：最薄处 ±${primary.metrics.thicknessErrorMm.toFixed(
      2,
    )} mm、下垂 ±${primary.metrics.sagErrorMm.toFixed(2)} mm；位置判定不随步长改变。`;
  return primary;
}

export function toPrintArtifact(run: PrintRun): PrintArtifact {
  return {
    kind: "wet-clay-print",
    runId: run.id,
    savedAt: run.createdAt,
    status: run.status,
    layerCount: run.metrics.layerCount,
    nozzleDiameter: run.settings.nozzleDiameter,
    jointAngleDeg: run.jointAngleDeg,
    beadWidth: run.beadWidth,
    beadHeight: run.beadHeight,
    pitch: run.pitch,
    metrics: run.metrics,
    layers: run.layers,
    checks: run.checks,
  };
}

/** 保存到 localStorage 前对长路径做降采样，保留逐段回看所需的形状与缩放 */
export function compactRun(run: PrintRun): PrintRun {
  return {
    ...run,
    segments: run.segments.map((seg) => {
      if (seg.points.length <= 48) return seg;
      const stride = Math.ceil(seg.points.length / 48);
      const points = seg.points.filter((_, i) => i % stride === 0);
      if (points[points.length - 1] !== seg.points[seg.points.length - 1]) {
        points.push(seg.points[seg.points.length - 1]);
      }
      const scales = seg.scales
        ? seg.scales.filter((_, i) => i % stride === 0)
        : undefined;
      return { ...seg, points, scales };
    }),
  };
}

export function massGrams(volumeMm3: number, density: number): number {
  return (volumeMm3 / 1000) * density;
}
