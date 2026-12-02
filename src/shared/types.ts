export interface ProfilePoint {
  id: string;
  height: number;
  radius: number;
}
export interface FormDraft {
  height: number;
  thickness: number;
  points: ProfilePoint[];
  clay: "stoneware" | "porcelain";
}
export interface GlazeLayer {
  id: string;
  material: "celadon" | "iron" | "cobalt" | "ash" | "clear";
  thickness: number;
}
export interface KilnSegment {
  id: string;
  minutes: number;
  target: number;
}
export interface Recipe {
  name: string;
  form: FormDraft;
  layers: GlazeLayer[];
  segments: KilnSegment[];
  printSettings?: PrintSettings;
  /** 成功打印后移交的真实坯体记录；存在时施釉/烧成/陈列都使用实际层纹轮廓 */
  print?: PrintArtifact | null;
}
export interface ThermalSample {
  minute: number;
  chamber: number;
  core: number;
  dose: number;
}
export interface FiringResult {
  id: string;
  createdAt: string;
  recipe: Recipe;
  color: string;
  shrinkage: number;
  cracking: number;
  flow: number;
  maturity: number;
  distortion: number;
  thermal: ThermalSample[];
  observations: string[];
}
export interface Comparison {
  id: string;
  recipe: Recipe;
  result: FiringResult;
}

// ---------------- 湿泥打印工作区 ----------------

/** 湿泥承载随干燥（龄期）变化的关系曲线 */
export type DryCurveKind = "exponential" | "linear" | "crust";

export interface PrintSettings {
  /** 喷嘴口径 mm */
  nozzleDiameter: number;
  /** 出料启动滞后（一阶响应时间常数）s */
  startupLag: number;
  /** 泥条行进速度 mm/s */
  travelSpeed: number;
  /** 层间等待 s */
  layerWait: number;
  /** 湿泥硬化时间常数 s（越大干得越慢、承载越弱） */
  dryTau: number;
  dryCurve: DryCurveKind;
  /** 圈定外观区域：剖面高度归一化区间 0..1 */
  appearFrom: number;
  appearTo: number;
  /** 起停接头所在方位角（度） */
  jointAngleDeg: number;
  /** 狭口/环缝封合驻留 s */
  sealDwell: number;
  /** 时间细化步长 s */
  timeDt: number;
  /** 允许系统为支撑自动追加等待 */
  autoSupportWait: boolean;
}

export type PrintSegmentKind =
  | "home"
  | "travel"
  | "prime"
  | "leadIn"
  | "wall"
  | "seal"
  | "leadOut"
  | "wait"
  | "supportWait";

export type PrintRole = "idle" | "joint" | "wall" | "support";

export interface RoutePoint {
  x: number;
  y: number;
  z: number;
}

export interface PrintSegment {
  id: string;
  ordinal: number;
  kind: PrintSegmentKind;
  /** 所属打印层（0 起）；全局动作（回零）为 -1 */
  layer: number;
  title: string;
  detail?: string;
  /** 中心线路径采样点；驻留段只有一个点 */
  points: RoutePoint[];
  /** 路径长度 mm（驻留为 0） */
  length: number;
  /** 行进速度 mm/s */
  speed: number;
  /** 计划时长 s */
  duration: number;
  /** 该段是否开喷 */
  extrudeCommand: boolean;
  role: PrintRole;
  /** 泥条所在区域：外观器壁 / 圈外接头引线 / 平台 */
  zone: "appearance" | "outline-joint" | "plate";
  critical: "overhang" | "narrow" | "seam" | null;
  /** 本层相对下层的径向悬挑 mm（收颈为向内、外撇为向外） */
  overhang?: number;
  /** 为支撑追加的等待 s */
  supportAdded?: number;
  /** 时间线（仿真后填充） */
  tStart: number;
  tEnd: number;
  /** 实际挤出体积 mm³（时间积分） */
  volumeMm3: number;
  /** 每个路径采样点的实际泥条截面缩放（滞后欠料/堆料） */
  scales?: number[];
  minFill?: number;
  /** 封合点瘤突径向增量 mm */
  lumpMm?: number;
  /** 该壁层累计下垂 mm */
  sagMm?: number;
  /** 逐段解释 */
  note?: string;
}

export interface PrintCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface PrintMetrics {
  totalExtrudedMm3: number;
  wallMm3: number;
  jointMm3: number;
  balanceError: number;
  minThicknessMm: number;
  minThicknessLocation: string;
  minThicknessLayer: number;
  minThicknessAngleDeg: number;
  sagMm: number;
  sagLocation: string;
  sagLayer: number;
  lumpMm: number;
  lumpLocation: string;
  lumpLayer: number;
  layerCount: number;
  bottomRingCount: number;
  totalDurationSec: number;
  supportWaitTotalSec: number;
  cavityContinuous: boolean;
  minWallFill: number;
  thinLimitMm: number;
  sagLimitMm: number;
  lumpLimitMm: number;
  /** 时间细化收敛误差估计 mm */
  thicknessErrorMm: number;
  sagErrorMm: number;
  dtUsed: number;
  dtRefined: number;
  refinementNote: string;
}

export interface PrintedLayerArtifact {
  index: number;
  /** 归一化高度 */
  h: number;
  /** 名义中心高 mm */
  y: number;
  /** 下垂后的实际中心高 mm */
  yActual: number;
  rMid: number;
  beadWidth: number;
  beadHeight: number;
  pitch: number;
  sag: number;
  lump: number;
  fillMin: number;
  overhang: number;
  critical: "overhang" | "narrow" | null;
}

export type PrintStatus = "success" | "failed";

export interface PrintRun {
  id: string;
  createdAt: string;
  formName: string;
  clay: FormDraft["clay"];
  formHeight: number;
  density: number;
  settings: PrintSettings;
  segments: PrintSegment[];
  layers: PrintedLayerArtifact[];
  metrics: PrintMetrics;
  checks: PrintCheck[];
  status: PrintStatus;
  failureReasons: string[];
  jointAngleDeg: number;
  jointOutset: number;
  beadWidth: number;
  beadHeight: number;
  pitch: number;
  appearance: { from: number; to: number };
}

/** 保存到文档、可逐段回看的打印记录（失败件同样保留实际坯体数据） */
export interface PrintRunRecord {
  id: string;
  createdAt: string;
  name: string;
  run: PrintRun;
}

/** 成功打印移交给施釉/烧成/陈列的真实坯体快照 */
export interface PrintArtifact {
  kind: "wet-clay-print";
  runId: string;
  savedAt: string;
  status: PrintStatus;
  layerCount: number;
  nozzleDiameter: number;
  jointAngleDeg: number;
  beadWidth: number;
  beadHeight: number;
  pitch: number;
  metrics: PrintMetrics;
  layers: PrintedLayerArtifact[];
  checks: PrintCheck[];
}

export interface StudioDocument {
  version: 1;
  recipe: Recipe;
  comparisons: Comparison[];
  works: FiringResult[];
  printRuns: PrintRunRecord[];
}
export type WorkspaceTab =
  | "form"
  | "print"
  | "glaze"
  | "kiln"
  | "firing"
  | "gallery";
