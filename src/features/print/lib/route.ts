import type {
  FormDraft,
  PrintSegment,
  PrintSettings,
  RoutePoint,
} from "@/shared/types";
import { radiusAt } from "@/features/form/lib/geometry";
import { bearingFactor, ageForBearing } from "../model/settings";

export interface LayerPlan {
  index: number;
  h: number;
  y: number;
  rOuter: number;
  rMid: number;
  overhang: number;
  critical: "overhang" | "narrow" | null;
}

export interface RouteGeometry {
  layerCount: number;
  pitch: number;
  beadWidth: number;
  beadHeight: number;
  jointOutset: number;
  primeTime: number;
  overlapLen: number;
  bottomRadii: number[];
}

export interface BuiltRoute {
  segments: PrintSegment[];
  layers: LayerPlan[];
  geo: RouteGeometry;
}

const DEG = Math.PI / 180;

/** 与 VesselScene 一致的方位约定：θ=0 指向 +Z */
export function pointAt(thetaDeg: number, radius: number, y: number): RoutePoint {
  const theta = thetaDeg * DEG;
  return { x: Math.sin(theta) * radius, y, z: Math.cos(theta) * radius };
}

export function distance3(a: RoutePoint, b: RoutePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function sampleLine(a: RoutePoint, b: RoutePoint, intervals: number): RoutePoint[] {
  const n = Math.max(1, intervals);
  const pts: RoutePoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    });
  }
  return pts;
}

function arcPoints(
  thetaStartDeg: number,
  sweepRad: number,
  radius: number,
  y: number,
  samples: number,
): RoutePoint[] {
  const sweepDeg = (sweepRad * 180) / Math.PI;
  const pts: RoutePoint[] = [];
  for (let i = 0; i <= samples; i++) {
    pts.push(pointAt(thetaStartDeg + (sweepDeg * i) / samples, radius, y));
  }
  return pts;
}

export function computeRouteGeometry(
  form: FormDraft,
  s: PrintSettings,
): { layers: LayerPlan[]; geo: RouteGeometry } {
  const D = s.nozzleDiameter;
  const beadWidth = D * 1.22; // 湿泥被层压后展宽
  const layerCount = Math.max(14, Math.min(90, Math.round(form.height / (D * 0.72))));
  const pitch = form.height / layerCount;
  const beadHeight = pitch * 1.22; // 竖向截面直径，相邻层有搭接
  const jointOutset = Math.min(17, Math.max(9, D * 1.9));
  const primeTime = Math.min(1.0, Math.max(0.12, s.startupLag * 0.7));
  const overlapLen = Math.min(9, Math.max(4, D * 0.85));

  const layers: LayerPlan[] = [];
  let previousRMid: number | null = null;
  for (let i = 0; i < layerCount; i++) {
    const h = (i + 0.5) / layerCount;
    const y = i * pitch + pitch / 2;
    const rOuter = radiusAt(form, h);
    const rMid = Math.max(D * 0.7, rOuter - form.thickness / 2);
    const overhang =
      previousRMid === null ? 0 : Math.abs(rMid - previousRMid);
    let critical: LayerPlan["critical"] = null;
    if (h >= 0.8) critical = "narrow";
    else if (overhang > D * 0.55) critical = "overhang";
    layers.push({ index: i, h, y, rOuter, rMid, overhang, critical });
    previousRMid = rMid;
  }

  // 底足封底同心环：把器底中央补成可挤出的泥条，而不是只切片轮廓
  const bottomRadii: number[] = [];
  const rInnerLimit = layers[0].rMid - beadWidth * 0.35;
  for (let r = beadWidth * 0.5; r < rInnerLimit; r += beadWidth * 0.92) {
    bottomRadii.push(r);
  }
  if (bottomRadii.length === 0) bottomRadii.push(beadWidth * 0.5);

  return {
    layers,
    geo: {
      layerCount,
      pitch,
      beadWidth,
      beadHeight,
      jointOutset,
      primeTime,
      overlapLen,
      bottomRadii,
    },
  };
}

/**
 * 生成完整路线：每个打印层 = 停喷移位 → 圈外接头站起喷预挤 →
 * 径向引入 → 360° 器壁环带（含搭接）→ 狭口/环缝封合驻留 →
 * 径向引出（停喷发生在圈外接头站）→ 层间等待 → 可选支撑加等。
 * 所有起停切换都落在外观轮廓之外的接头引线上，壁环闭合，不穿越内腔。
 */
export function buildRoute(form: FormDraft, s: PrintSettings): BuiltRoute {
  const { layers, geo } = computeRouteGeometry(form, s);
  const segments: PrintSegment[] = [];
  let ordinal = 0;
  let clock = 0;
  const thetaJ = s.jointAngleDeg;
  const v = s.travelSpeed;

  const push = (
    partial: Omit<PrintSegment, "id" | "ordinal" | "tStart" | "tEnd" | "volumeMm3">,
  ): PrintSegment => {
    const seg: PrintSegment = {
      ...partial,
      id: `seg-${ordinal}`,
      ordinal,
      tStart: 0,
      tEnd: 0,
      volumeMm3: 0,
    };
    ordinal += 1;
    segments.push(seg);
    clock += seg.duration;
    return seg;
  };

  const homeOrigin: RoutePoint = { x: 0, y: 0, z: 0 };
  const firstJoint = pointAt(thetaJ, layers[0].rMid + geo.jointOutset, 0);
  push({
    kind: "home",
    layer: -1,
    title: "就位 · 喷嘴回到起点",
    detail: "从机床原点移动到底足接头站，全程不挤泥。",
    points: [homeOrigin, firstJoint],
    length: distance3(homeOrigin, firstJoint),
    speed: v,
    duration: distance3(homeOrigin, firstJoint) / v,
    extrudeCommand: false,
    role: "idle",
    zone: "plate",
    critical: null,
  });

  // ---- 底足封底同心环 ----
  let cursor: RoutePoint = firstJoint;
  geo.bottomRadii.forEach((rB, k) => {
    const y0 = layers[0].y;
    const start = pointAt(thetaJ, rB, y0);
    push({
      kind: "travel",
      layer: 0,
      title: `移位 · 底封环 ${k + 1}/${geo.bottomRadii.length}`,
      detail: "停喷状态下移到下一道底封环起点。",
      points: [cursor, start],
      length: distance3(cursor, start),
      speed: v,
      duration: distance3(cursor, start) / v,
      extrudeCommand: false,
      role: "idle",
      zone: "plate",
      critical: null,
    });
    const sweep = Math.PI * 2 + Math.min(geo.overlapLen / Math.max(1, rB), 0.5);
    const arcLen = rB * sweep;
    const samples = Math.min(96, Math.max(40, Math.round(arcLen / 1.6)));
    push({
      kind: "wall",
      layer: 0,
      title: `底足封底泥条 ${k + 1}/${geo.bottomRadii.length}`,
      detail: "同心泥环补实器底，与第一层壁环搭接，保证内腔底部连续。",
      points: arcPoints(thetaJ, sweep, rB, y0, samples),
      length: arcLen,
      speed: v,
      duration: arcLen / v,
      extrudeCommand: true,
      role: "wall",
      zone: "appearance",
      critical: null,
    });
    // 弧终点角度 = thetaJ + sweep（弧度换算回度）
    cursor = pointAt(thetaJ + (sweep * 180) / Math.PI, rB, y0);
  });

  // ---- 逐层器壁 ----
  const wallClock: number[] = [];
  layers.forEach((plan, i) => {
    const y = plan.y;
    const rMid = plan.rMid;
    const rJ = rMid + geo.jointOutset;
    const J = pointAt(thetaJ, rJ, y);
    const A = pointAt(thetaJ, rMid, y);
    const arcAngle = Math.PI * 2 + geo.overlapLen / rMid;
    const arcLen = rMid * arcAngle;
    const thetaEndDeg = thetaJ + (arcAngle * 180) / Math.PI;
    const E = pointAt(thetaEndDeg, rMid, y);
    const K = pointAt(thetaEndDeg, rJ, y);

    push({
      kind: "travel",
      layer: i,
      title: `移位 · 第 ${i + 1} 层接头站`,
      detail:
        i === 0
          ? "从底封区移到第一层圈外接头站；停喷移位，不跨越内腔。"
          : "上一层停喷后，沿外侧接头轨道移到本层接头站。",
      points: [cursor, J],
      length: distance3(cursor, J),
      speed: v,
      duration: distance3(cursor, J) / v,
      extrudeCommand: false,
      role: "idle",
      zone: "outline-joint",
      critical: null,
    });

    push({
      kind: "prime",
      layer: i,
      title: `起喷预挤 · 第 ${i + 1} 层接头`,
      detail: `在外观轮廓之外的接头站先挤 ${geo.primeTime.toFixed(2)} s，让出料滞后在入墙前完成，预挤泥计入接头余料。`,
      points: [J],
      length: 0,
      speed: v,
      duration: geo.primeTime,
      extrudeCommand: true,
      role: "joint",
      zone: "outline-joint",
      critical: null,
    });

    const leadInPts = sampleLine(J, A, Math.max(2, Math.round(geo.jointOutset / 1.4)));
    push({
      kind: "leadIn",
      layer: i,
      title: `接头引入 · 第 ${i + 1} 层`,
      detail: "泥条沿径向从圈外接头站进入壁环起点；启动滞后的残余欠料只可能出现在这段衔接处。",
      points: leadInPts,
      length: geo.jointOutset,
      speed: v,
      duration: geo.jointOutset / v,
      extrudeCommand: true,
      role: "joint",
      zone: "outline-joint",
      critical: null,
    });

    wallClock[i] = clock;
    const samples = Math.min(168, Math.max(56, Math.round(arcLen / 1.6)));
    const wallNote =
      plan.critical === "narrow"
        ? `处于颈部/口沿狭口环带（归一高度 ${plan.h.toFixed(2)}），环周最短，封合驻留过长最易堆瘤。`
        : plan.critical === "overhang"
          ? `相对下层径向悬挑 ${plan.overhang.toFixed(1)} mm，泥条悬空部分需要下层承载；速度过快会放大下垂。`
          : `常规环带，半径 ${rMid.toFixed(1)} mm，整环闭合并带 ${geo.overlapLen.toFixed(1)} mm 搭接。`;
    push({
      kind: "wall",
      layer: i,
      title: `器壁泥条 · 第 ${i + 1}/${geo.layerCount} 层`,
      detail: wallNote,
      points: arcPoints(thetaJ, arcAngle, rMid, y, samples),
      length: arcLen,
      speed: v,
      duration: arcLen / v,
      extrudeCommand: true,
      role: "wall",
      zone: "appearance",
      critical: plan.critical === "narrow" ? "narrow" : plan.critical === "overhang" ? "overhang" : null,
      overhang: plan.overhang,
    });

    push({
      kind: "seal",
      layer: i,
      title: `环缝封合 · 第 ${i + 1} 层${plan.critical === "narrow" ? "（狭口）" : ""}`,
      detail: `环端搭接后原位驻留 ${s.sealDwell.toFixed(2)} s 熔接环缝；驻留期间仍在出料，超过焊接余量的部分会堆成瘤。`,
      points: [E],
      length: 0,
      speed: v,
      duration: s.sealDwell,
      extrudeCommand: true,
      role: "wall",
      zone: "appearance",
      critical: "seam",
    });

    const leadOutPts = sampleLine(E, K, Math.max(2, Math.round(geo.jointOutset / 1.4)));
    push({
      kind: "leadOut",
      layer: i,
      title: `接头引出 · 第 ${i + 1} 层`,
      detail: "封合后泥条沿径向引回圈外接头站，停喷指令在外观区之外发出。",
      points: leadOutPts,
      length: geo.jointOutset,
      speed: v,
      duration: geo.jointOutset / v,
      extrudeCommand: true,
      role: "joint",
      zone: "outline-joint",
      critical: null,
    });

    push({
      kind: "wait",
      layer: i,
      title: `层间等待 · 第 ${i + 1} 层后`,
      detail: `停喷等待 ${s.layerWait.toFixed(1)} s，让本层泥条失水硬化、提高承载。`,
      points: [K],
      length: 0,
      speed: 0,
      duration: s.layerWait,
      extrudeCommand: false,
      role: "idle",
      zone: "outline-joint",
      critical: null,
    });

    // 为下一层的悬挑段追加支撑等待
    if (i < layers.length - 1 && s.autoSupportWait && layers[i + 1].critical === "overhang") {
      const next = layers[i + 1];
      const nextJ = pointAt(thetaJ, next.rMid + geo.jointOutset, next.y);
      const nextLeadDur = geo.jointOutset / v;
      const nextTravelDur = distance3(K, nextJ) / v;
      const ageBase =
        clock + nextTravelDur + geo.primeTime + nextLeadDur - wallClock[i];
      const targetK = 0.55;
      const ageNeed = ageForBearing(targetK, s);
      const added = Math.max(
        0,
        Math.min(14, Math.round(Math.max(0, ageNeed - ageBase) / 0.5) * 0.5),
      );
      if (added >= 0.5) {
        const kBefore = bearingFactor(ageBase, s);
        const kAfter = bearingFactor(ageBase + added, s);
        push({
          kind: "supportWait",
          layer: i,
          title: `支撑加等 · 第 ${i + 1}→${i + 2} 层悬空段`,
          detail: `下一层径向悬挑 ${next.overhang.toFixed(1)} mm；此刻支撑泥条承载率约 ${(kBefore * 100).toFixed(0)}%，追加等待 ${added.toFixed(1)} s 后升至 ${(kAfter * 100).toFixed(0)}%（目标 ${(targetK * 100).toFixed(0)}%）。`,
          points: [K],
          length: 0,
          speed: 0,
          duration: added,
          extrudeCommand: false,
          role: "support",
          zone: "outline-joint",
          critical: "overhang",
          supportAdded: added,
          note: "为支撑增加等待",
        });
      }
    }

    cursor = K;
  });

  const park = pointAt(thetaJ, layers[layers.length - 1].rMid + geo.jointOutset, 0);
  push({
    kind: "home",
    layer: -1,
    title: "打印完成 · 喷嘴回零",
    detail: "最后一段停喷移位，喷嘴回到平台接头站。",
    points: [cursor, park],
    length: distance3(cursor, park),
    speed: v,
    duration: distance3(cursor, park) / v,
    extrudeCommand: false,
    role: "idle",
    zone: "plate",
    critical: null,
  });

  return { segments, layers, geo };
}
