import type { FormDraft, PrintArtifact } from "@/shared/types";
import { radiusAt } from "@/features/form/lib/geometry";

/**
 * 由实际打印层数据生成车削剖面：
 * 外/内轮廓取每层椭圆泥条截面的包络（含下垂偏移），
 * 因此层纹起伏、收颈下垂都留在几何里；烧成缩放与变形在此基础上叠加，
 * 烧后展示不会回到理想轮廓。
 */
export function printedLatheProfile(
  art: PrintArtifact,
  form: FormDraft,
  shrinkage = 0,
  distortion = 0,
): [number, number][] {
  const factor = 1 - shrinkage;
  const H = form.height;
  const STEPS = 260;
  const outer: [number, number][] = [];
  const inner: [number, number][] = [];

  for (let k = 0; k <= STEPS; k++) {
    const y = (k / STEPS) * H;
    let rOut = 0;
    let rIn = Number.POSITIVE_INFINITY;
    for (const layer of art.layers) {
      const halfH = layer.beadHeight / 2;
      const halfW = layer.beadWidth / 2;
      const dy = (y - layer.yActual) / halfH;
      if (Math.abs(dy) <= 1) {
        const envelope = Math.sqrt(Math.max(0, 1 - dy * dy));
        rOut = Math.max(rOut, layer.rMid + halfW * envelope);
        rIn = Math.min(rIn, layer.rMid - halfW * envelope);
      }
    }
    if (!Number.isFinite(rIn)) {
      rIn = Math.max(0, rOut - form.thickness);
    }
    const hn = y / H;
    const warp = 1 + distortion * Math.sin(hn * Math.PI);
    outer.push([rOut * factor * warp, y * factor]);
    inner.push([Math.max(0, rIn) * factor * warp, y * factor]);
  }

  // 内腔地板高度 = 最底层泥条顶部
  const first = art.layers[0];
  const floorY = first ? first.yActual + first.beadHeight / 2 : form.thickness;

  const profile: [number, number][] = [[0, 0]];
  for (const point of outer) profile.push(point);
  for (let k = inner.length - 1; k >= 0; k--) {
    const [r, y] = inner[k];
    if (y >= floorY * factor - 0.01) profile.push([r, y]);
  }
  profile.push([0, Math.max(form.thickness, floorY) * factor]);
  return profile;
}

/** 每层壁环外表面中心半径（用于层纹线/接缝/瘤的摆放），已含烧缩 */
export function printedLayerRing(
  art: PrintArtifact,
  layerIndex: number,
  shrinkage = 0,
  distortion = 0,
): { radius: number; y: number } {
  const factor = 1 - shrinkage;
  const layer = art.layers[Math.min(layerIndex, art.layers.length - 1)];
  const hn = layer.h;
  const warp = 1 + distortion * Math.sin(hn * Math.PI);
  return {
    radius: (layer.rMid + layer.beadWidth / 2) * factor * warp + 0.25,
    y: layer.yActual * factor,
  };
}

/** 兜底：没有打印记录时仍可使用理想轮廓（保持原行为） */
export function idealOuterRadius(form: FormDraft, h: number): number {
  return radiusAt(form, h);
}
