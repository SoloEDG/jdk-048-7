import type { FormDraft, PrintRun, PrintSegment } from "@/shared/types";
import { radiusAt } from "@/features/form/lib/geometry";

const W = 320;
const H = 280;
const AXIS_X = 42;
const BASE_Y = 252;
const TOP_Y = 20;

function segStroke(seg: PrintSegment): { stroke: string; width: number; dash?: string } {
  if (seg.kind === "wall") {
    const risky =
      (seg.sagMm ?? 0) > 0 || (seg.title.includes("底足") === false && seg.critical);
    return { stroke: risky ? "#b06a48" : "#a36649", width: 3 };
  }
  if (seg.kind === "seal") return { stroke: "#c07a4d", width: 3.4 };
  if (seg.kind === "prime") return { stroke: "#8d7860", width: 2.4 };
  if (seg.kind === "leadIn" || seg.kind === "leadOut")
    return { stroke: "#9c8468", width: 2.6 };
  if (seg.kind === "supportWait") return { stroke: "#c08a3e", width: 1.6, dash: "4 3" };
  return { stroke: "#8d9283", width: 1.2, dash: "3 4" };
}

export function RouteMap({ run, form }: { run: PrintRun; form: FormDraft }) {
  const maxR = Math.max(...form.points.map((p) => p.radius));
  const rMax = maxR + run.jointOutset + 14;
  const sx = (W - AXIS_X - 14) / rMax;
  const sy = (BASE_Y - TOP_Y) / form.height;
  const X = (r: number) => AXIS_X + r * sx;
  const Y = (y: number) => BASE_Y - y * sy;

  const idealOuter = Array.from({ length: 100 }, (_, i) => {
    const h = i / 99;
    return `${X(radiusAt(form, h)).toFixed(1)},${Y(h * form.height).toFixed(1)}`;
  }).join(" ");
  const yA0 = run.appearance.from * form.height;
  const yA1 = run.appearance.to * form.height;

  const pathOf = (seg: PrintSegment) =>
    seg.points
      .map((p) => {
        const r = Math.hypot(p.x, p.z);
        return `${X(r).toFixed(1)},${Y(p.y).toFixed(1)}`;
      })
      .join(" ");

  return (
    <div className="route-map-card">
      <div className="subheading">
        <h3>路线剖面 · 泥条与接头位置</h3>
        <span>右半剖面 · mm 比例</span>
      </div>
      <svg
        className="route-map"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="打印路线剖面图：绿色区间为圈定外观区域，褐色为器壁泥条，外侧深色为圈外接头引线"
      >
        <rect
          x={AXIS_X}
          y={Y(yA1)}
          width={W - AXIS_X - 8}
          height={Math.max(1, Y(yA0) - Y(yA1))}
          fill="#5d785c"
          opacity="0.07"
        />
        <line x1={AXIS_X} y1={TOP_Y - 6} x2={AXIS_X} y2={BASE_Y + 4} stroke="#c9c2b2" strokeDasharray="3 4" />
        <line x1={AXIS_X - 6} y1={BASE_Y} x2={W - 8} y2={BASE_Y} stroke="#c9c2b2" />
        <line x1={AXIS_X} y1={Y(yA0)} x2={W - 8} y2={Y(yA0)} stroke="#5d785c" strokeWidth="1" strokeDasharray="5 3" />
        <line x1={AXIS_X} y1={Y(yA1)} x2={W - 8} y2={Y(yA1)} stroke="#5d785c" strokeWidth="1" strokeDasharray="5 3" />
        <text x={W - 10} y={Y(yA1) - 4} textAnchor="end" fontSize="9" fill="#4f6651">
          外观区上界 {yA1.toFixed(0)}
        </text>
        <text x={W - 10} y={Y(yA0) + 12} textAnchor="end" fontSize="9" fill="#4f6651">
          外观区下界 {yA0.toFixed(0)}
        </text>
        <polyline points={idealOuter} fill="none" stroke="#b7ab97" strokeWidth="1.4" />
        {run.segments.map((seg) => {
          if (seg.points.length < 2 && seg.kind !== "seal" && seg.kind !== "prime") {
            if (seg.points.length === 1 && (seg.kind === "wait" || seg.kind === "supportWait")) {
              const p = seg.points[0];
              const r = Math.hypot(p.x, p.z);
              return (
                <circle
                  key={seg.id}
                  cx={X(r)}
                  cy={Y(p.y)}
                  r={seg.kind === "supportWait" ? 3.4 : 2.4}
                  fill={seg.kind === "supportWait" ? "#c08a3e" : "#6f7a63"}
                />
              );
            }
            return null;
          }
          const style = segStroke(seg);
          return (
            <polyline
              key={seg.id}
              points={pathOf(seg)}
              fill="none"
              stroke={style.stroke}
              strokeWidth={style.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={style.dash}
              opacity={seg.extrudeCommand ? 0.95 : 0.8}
            />
          );
        })}
        {run.segments
          .filter((seg) => seg.kind === "seal")
          .map((seg) => {
            const p = seg.points[0];
            const r = Math.hypot(p.x, p.z);
            const lump = seg.lumpMm ?? 0;
            return (
              <circle
                key={`${seg.id}-lump`}
                cx={X(r)}
                cy={Y(p.y)}
                r={Math.max(1.8, lump * sx * 0.9)}
                fill={lump > run.metrics.lumpLimitMm * 0.7 ? "#b4553c" : "#c07a4d"}
                opacity="0.85"
              />
            );
          })}
        <text x={AXIS_X + 4} y={BASE_Y + 16} fontSize="9" fill="#6b6e63">
          中心轴
        </text>
        <text x={W - 10} y={BASE_Y + 16} textAnchor="end" fontSize="9" fill="#6b6e63">
          径向 mm（展开比例）
        </text>
      </svg>
      <div className="route-map-legend">
        <span><i style={{ background: "#a36649" }} />器壁泥条</span>
        <span><i style={{ background: "#9c8468" }} />圈外接头引线</span>
        <span><i style={{ background: "#8d9283" }} />停喷移位</span>
        <span><i style={{ background: "#c08a3e" }} />支撑加等</span>
        <span><i style={{ background: "#5d785c" }} />外观区域</span>
      </div>
    </div>
  );
}
