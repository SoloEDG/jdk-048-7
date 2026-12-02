import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FormDraft, PrintRun, PrintSegment, RoutePoint } from "@/shared/types";
import { latheProfile } from "@/features/form/lib/geometry";

export interface PrintSceneHandle {
  /** 设定播放时刻（仿真秒）；null 表示完整路线预览 */
  setTime: (t: number | null) => void;
  setFocus: (segmentId: string | null) => void;
}

interface SceneProps {
  run: PrintRun;
  form: FormDraft;
}

interface BeadInfo {
  seg: PrintSegment;
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  radial: number;
}

interface BlobInfo {
  seg: PrintSegment;
  mesh: THREE.Mesh;
}

const RADIAL = 12;

function segmentColor(seg: PrintSegment, run: PrintRun): string {
  if (seg.kind === "seal") {
    return (seg.lumpMm ?? 0) > run.metrics.lumpLimitMm * 0.7
      ? "#b4553c"
      : "#cc8f60";
  }
  if (seg.kind === "wall") {
    if ((seg.sagMm ?? 0) > run.metrics.sagLimitMm * 0.7) return "#b06a48";
    return "#b9825d";
  }
  if (seg.kind === "prime") return "#8d7860";
  if (seg.kind === "leadIn" || seg.kind === "leadOut") return "#9c8468";
  return "#a08a6e";
}

/** 沿中心线路径扫掠椭圆截面，每个采样点可带截面缩放 */
function buildBeadGeometry(
  seg: PrintSegment,
  beadWidth: number,
  beadHeight: number,
): THREE.BufferGeometry {
  const pts = seg.points;
  const rings = pts.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const scales = seg.scales ?? pts.map(() => 1);

  for (let i = 0; i < rings; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(rings - 1, i + 1)];
    const tangent = new THREE.Vector3(
      next.x - prev.x,
      next.y - prev.y,
      next.z - prev.z,
    );
    if (tangent.lengthSq() < 1e-8) tangent.set(1, 0, 0);
    tangent.normalize();
    const side = new THREE.Vector3().crossVectors(tangent, up);
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
    side.normalize();
    const scale = scales[i] ?? 1;
    const a = (beadWidth / 2) * scale;
    const c = (beadHeight / 2) * scale;
    for (let j = 0; j < RADIAL; j++) {
      const phi = (j / RADIAL) * Math.PI * 2;
      const cos = Math.cos(phi);
      const sin = Math.sin(phi);
      positions.push(
        p.x + side.x * cos * a + up.x * sin * c,
        p.y + side.y * cos * a + up.y * sin * c,
        p.z + side.z * cos * a + up.z * sin * c,
      );
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const j2 = (j + 1) % RADIAL;
      const a = i * RADIAL + j;
      const b = i * RADIAL + j2;
      const c = (i + 1) * RADIAL + j;
      const d = (i + 1) * RADIAL + j2;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function lerpPoint(a: RoutePoint, b: RoutePoint, f: number): RoutePoint {
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
  };
}

export const PrintScene = forwardRef<PrintSceneHandle, SceneProps>(
  function PrintScene({ run, form }, ref) {
    const host = useRef<HTMLDivElement>(null);
    const apiRef = useRef<PrintSceneHandle | null>(null);
    const [unavailable, setUnavailable] = useState(false);

    useImperativeHandle(
      ref,
      () => ({
        setTime: (t) => apiRef.current?.setTime(t),
        setFocus: (id) => apiRef.current?.setFocus(id),
      }),
      [],
    );

    useEffect(() => {
      const element = host.current;
      if (!element) return;
      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        setUnavailable(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      element.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(33, 1, 1, 3000);
      const targetY = run.formHeight * 0.42;
      camera.position.set(270, run.formHeight * 0.95 + 60, 390);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, targetY, 0);
      controls.enableDamping = true;
      controls.enablePan = false;
      controls.minDistance = 160;
      controls.maxDistance = 820;
      controls.maxPolarAngle = Math.PI * 0.495;

      scene.add(new THREE.HemisphereLight("#fff8e9", "#8d8878", 3.1));
      const light = new THREE.DirectionalLight("#fff5df", 4.2);
      light.position.set(-180, 360, 220);
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.left = -280;
      light.shadow.camera.right = 280;
      light.shadow.camera.top = 280;
      light.shadow.camera.bottom = -280;
      scene.add(light);
      const rim = new THREE.DirectionalLight("#cbe2e6", 2);
      rim.position.set(160, 200, -160);
      scene.add(rim);

      // 打印平台
      const plateGeo = new THREE.CylinderGeometry(118, 122, 10, 96);
      const plateMat = new THREE.MeshStandardMaterial({
        color: "#d8d0bf",
        roughness: 0.95,
      });
      const plate = new THREE.Mesh(plateGeo, plateMat);
      plate.position.y = -5;
      plate.receiveShadow = true;
      scene.add(plate);
      const grid = new THREE.GridHelper(260, 26, "#b9b2a2", "#cfc8b8");
      grid.position.y = 0.15;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.5;
      scene.add(grid);

      // 理想器形幽灵轮廓，便于对照实际泥条是否偏离
      const ghostGeo = new THREE.LatheGeometry(
        latheProfile(form, 0, 0).map(([x, y]) => new THREE.Vector2(x, y)),
        96,
      );
      const ghostMat = new THREE.MeshBasicMaterial({
        color: "#8a7a63",
        transparent: true,
        opacity: 0.07,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ghost = new THREE.Mesh(ghostGeo, ghostMat);
      scene.add(ghost);

      // 圈定外观区域：上下界环 + 半透明筒带
      const maxR = Math.max(...form.points.map((p) => p.radius));
      const yA0 = run.appearance.from * run.formHeight;
      const yA1 = run.appearance.to * run.formHeight;
      const bandMat = new THREE.MeshBasicMaterial({
        color: "#5d785c",
        transparent: true,
        opacity: 0.05,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const bandGeo = new THREE.CylinderGeometry(
        maxR + 12,
        maxR + 12,
        Math.max(1, yA1 - yA0),
        96,
        1,
        true,
      );
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.y = (yA0 + yA1) / 2;
      scene.add(band);
      const ringMat = new THREE.LineBasicMaterial({
        color: "#5d785c",
        transparent: true,
        opacity: 0.8,
      });
      for (const y of [yA0, yA1]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 128; i++) {
          const th = (i / 128) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.sin(th) * (maxR + 12), y, Math.cos(th) * (maxR + 12)));
        }
        const ring = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          ringMat,
        );
        scene.add(ring);
      }

      const beadGroup = new THREE.Group();
      scene.add(beadGroup);
      const beadInfos: BeadInfo[] = [];
      const blobInfos: BlobInfo[] = [];
      const lineMaterials: THREE.Material[] = [];
      const disposableGeos: THREE.BufferGeometry[] = [
        plateGeo,
        ghostGeo,
        bandGeo,
      ];

      // 移位/空移中心线（不是泥条，只用于回看衔接）
      for (const seg of run.segments) {
        if (seg.length <= 0 || seg.points.length < 2) continue;
        if (seg.extrudeCommand) continue;
        const pts = seg.points.map((p) => new THREE.Vector3(p.x, p.y + 0.4, p.z));
        const geoLine = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineDashedMaterial({
          color: seg.kind === "supportWait" ? "#c08a3e" : "#7d8471",
          dashSize: 2.2,
          gapSize: 1.6,
          transparent: true,
          opacity: seg.kind === "supportWait" ? 0.9 : 0.55,
        });
        lineMaterials.push(mat);
        const line = new THREE.Line(geoLine, mat);
        line.computeLineDistances();
        scene.add(line);
        disposableGeos.push(geoLine);
      }

      // 接头站纵向轨道（所有起停接头方位一致、位于外观轮廓之外）
      const jointPts = run.segments
        .filter((seg) => seg.kind === "prime")
        .map((seg) => seg.points[0])
        .map((p) => new THREE.Vector3(p.x, p.y, p.z));
      if (jointPts.length > 1) {
        const spineGeo = new THREE.BufferGeometry().setFromPoints(jointPts);
        const spineMat = new THREE.LineDashedMaterial({
          color: "#8a7a63",
          dashSize: 3,
          gapSize: 2,
          transparent: true,
          opacity: 0.7,
        });
        lineMaterials.push(spineMat);
        const spine = new THREE.Line(spineGeo, spineMat);
        spine.computeLineDistances();
        scene.add(spine);
        disposableGeos.push(spineGeo);
      }

      // 实际泥条段（仅开喷的移动段生成扫掠泥条；停喷移位只保留虚线中心线）
      const sphereGeo = new THREE.SphereGeometry(1, 18, 14);
      disposableGeos.push(sphereGeo);
      for (const seg of run.segments) {
        if (seg.points.length > 1 && seg.length > 0 && seg.extrudeCommand) {
          const geoBead = buildBeadGeometry(seg, run.beadWidth, run.beadHeight);
          const mat = new THREE.MeshStandardMaterial({
            color: segmentColor(seg, run),
            roughness: 0.82,
            metalness: 0,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geoBead, mat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          beadGroup.add(mesh);
          beadInfos.push({ seg, mesh, geo: geoBead, radial: RADIAL });
          disposableGeos.push(geoBead);
          lineMaterials.push(mat);
        } else if (seg.points.length === 1 && seg.extrudeCommand) {
          const mat = new THREE.MeshStandardMaterial({
            color: segmentColor(seg, run),
            roughness: 0.85,
            side: THREE.DoubleSide,
          });
          const blob = new THREE.Mesh(sphereGeo, mat);
          const p = seg.points[0];
          blob.position.set(p.x, p.y, p.z);
          if (seg.kind === "seal") {
            const lump = seg.lumpMm ?? 0;
            blob.scale.set(
              run.beadWidth * 0.62,
              run.beadHeight * 0.62,
              Math.max(run.beadWidth * 0.42, lump),
            );
            blob.rotation.y = Math.atan2(p.x, p.z);
          } else {
            const r = Math.min(
              6,
              Math.max(1.6, Math.cbrt((3 * seg.volumeMm3) / (4 * Math.PI)) * 0.85),
            );
            blob.scale.set(r, r * 0.82, r);
          }
          blob.castShadow = true;
          beadGroup.add(blob);
          blobInfos.push({ seg, mesh: blob });
          lineMaterials.push(mat);
        } else if (seg.kind === "wait" || seg.kind === "supportWait") {
          // 等待位置标记环
          const ringGeo = new THREE.RingGeometry(
            run.beadWidth * 0.7,
            run.beadWidth * 0.95,
            28,
          );
          const ringMatWait = new THREE.MeshBasicMaterial({
            color: seg.kind === "supportWait" ? "#c08a3e" : "#6f7a63",
            transparent: true,
            opacity: seg.kind === "supportWait" ? 0.95 : 0.55,
            side: THREE.DoubleSide,
          });
          const marker = new THREE.Mesh(ringGeo, ringMatWait);
          const p = seg.points[0];
          marker.rotation.x = -Math.PI / 2;
          marker.position.set(p.x, p.y + 0.3, p.z);
          scene.add(marker);
          disposableGeos.push(ringGeo);
          lineMaterials.push(ringMatWait);
        }
      }

      // 缺陷定位标记
      const markerGroup = new THREE.Group();
      scene.add(markerGroup);
      const markerMat = new THREE.MeshStandardMaterial({
        color: "#c0563f",
        emissive: "#7a2415",
        emissiveIntensity: 0.6,
        roughness: 0.5,
      });
      lineMaterials.push(markerMat);
      const addMarker = (p: RoutePoint, size: number) => {
        const m = new THREE.Mesh(new THREE.OctahedronGeometry(size, 0), markerMat);
        m.position.set(p.x, p.y + size * 0.6, p.z);
        markerGroup.add(m);
        disposableGeos.push(m.geometry);
      };
      const worstSag = run.layers[run.metrics.sagLayer];
      if (worstSag && run.metrics.sagMm > 0.4) {
        const theta = (run.jointAngleDeg * Math.PI) / 180;
        const r = worstSag.rMid + run.beadWidth / 2 + 2;
        addMarker(
          {
            x: Math.sin(theta) * r,
            y: worstSag.yActual,
            z: Math.cos(theta) * r,
          },
          Math.max(2.4, Math.min(6, run.metrics.sagMm * 0.9)),
        );
      }
      const worstLumpSeg = run.segments.find(
        (s) => s.kind === "seal" && s.layer === run.metrics.lumpLayer,
      );
      if (worstLumpSeg?.points[0] && run.metrics.lumpMm > 1.2) {
        addMarker(worstLumpSeg.points[0], Math.max(2.6, run.metrics.lumpMm * 0.7));
      }
      const thinLayer = run.layers[run.metrics.minThicknessLayer];
      if (thinLayer) {
        const theta = (run.metrics.minThicknessAngleDeg * Math.PI) / 180;
        const r = thinLayer.rMid + run.beadWidth / 2 + 1.5;
        addMarker(
          {
            x: Math.sin(theta) * r,
            y: thinLayer.yActual,
            z: Math.cos(theta) * r,
          },
          2.6,
        );
      }

      // 喷嘴（播放时显示）
      const nozzle = new THREE.Group();
      const metalMat = new THREE.MeshStandardMaterial({
        color: "#9aa0a6",
        metalness: 0.85,
        roughness: 0.28,
      });
      const tipMat = new THREE.MeshStandardMaterial({
        color: "#6f7680",
        metalness: 0.9,
        roughness: 0.22,
      });
      lineMaterials.push(metalMat, tipMat);
      const tipGeo = new THREE.CylinderGeometry(3.4, 1.5, 11, 20);
      const tip = new THREE.Mesh(tipGeo, tipMat);
      tip.position.y = 5.5;
      tip.castShadow = true;
      nozzle.add(tip);
      disposableGeos.push(tipGeo);
      const bodyGeo = new THREE.CylinderGeometry(5.2, 5.2, 24, 24);
      const body = new THREE.Mesh(bodyGeo, metalMat);
      body.position.y = 23;
      body.castShadow = true;
      nozzle.add(body);
      disposableGeos.push(bodyGeo);
      const flowDot = new THREE.Mesh(
        new THREE.SphereGeometry(1.9, 12, 10),
        new THREE.MeshStandardMaterial({ color: "#c98a5e", roughness: 0.7 }),
      );
      flowDot.position.y = 0.2;
      nozzle.add(flowDot);
      lineMaterials.push(flowDot.material as THREE.Material);
      nozzle.visible = false;
      scene.add(nozzle);

      let currentTime: number | null = null;
      let focusId: string | null = null;

      const applyFocus = () => {
        for (const info of beadInfos) {
          const mat = info.mesh.material as THREE.MeshStandardMaterial;
          if (info.seg.id === focusId) {
            mat.emissive.set("#d99a55");
            mat.emissiveIntensity = 0.55;
          } else {
            mat.emissive.set("#000000");
            mat.emissiveIntensity = 0;
          }
        }
        for (const info of blobInfos) {
          const mat = info.mesh.material as THREE.MeshStandardMaterial;
          if (info.seg.id === focusId) {
            mat.emissive.set("#d99a55");
            mat.emissiveIntensity = 0.55;
          } else {
            mat.emissive.set("#000000");
            mat.emissiveIntensity = 0;
          }
        }
      };

      const nozzlePositionAt = (t: number): { p: RoutePoint; extruding: boolean } => {
        const segs = run.segments;
        let active = segs.find((s) => t >= s.tStart && t < s.tEnd);
        if (!active) {
          if (t >= run.metrics.totalDurationSec) {
            const last = segs[segs.length - 1];
            active = last;
            return { p: last.points[last.points.length - 1], extruding: false };
          }
          const first = segs[0];
          return { p: first.points[0], extruding: false };
        }
        const f = Math.min(
          1,
          Math.max(0, (t - active.tStart) / Math.max(1e-6, active.duration)),
        );
        let p: RoutePoint;
        if (active.points.length === 1) {
          p = active.points[0];
        } else {
          const fi = f * (active.points.length - 1);
          const i0 = Math.floor(fi);
          const i1 = Math.min(active.points.length - 1, i0 + 1);
          p = lerpPoint(active.points[i0], active.points[i1], fi - i0);
        }
        return { p, extruding: active.extrudeCommand };
      };

      const applyTime = () => {
        if (currentTime === null) {
          for (const info of beadInfos) {
            info.mesh.visible = true;
            info.geo.setDrawRange(0, info.geo.index ? info.geo.index.count : 0);
          }
          for (const info of blobInfos) info.mesh.visible = true;
          nozzle.visible = false;
          return;
        }
        const t = currentTime;
        for (const info of beadInfos) {
          const seg = info.seg;
          const indexCount = info.geo.index?.count ?? 0;
          const perInterval = info.radial * 6;
          if (t < seg.tStart) {
            info.mesh.visible = false;
          } else if (t >= seg.tEnd) {
            info.mesh.visible = true;
            info.geo.setDrawRange(0, indexCount);
          } else {
            info.mesh.visible = true;
            const f = (t - seg.tStart) / Math.max(1e-6, seg.duration);
            const intervals = seg.points.length - 1;
            const revealed = Math.max(0, Math.floor(f * intervals));
            info.geo.setDrawRange(0, Math.min(indexCount, revealed * perInterval));
          }
        }
        for (const info of blobInfos) {
          const seg = info.seg;
          if (t < seg.tStart) {
            info.mesh.visible = false;
          } else if (t >= seg.tEnd) {
            info.mesh.visible = true;
            info.mesh.scale.setScalar(1);
            // 恢复封合瘤/预挤 blob 的独立缩放（setScalar 会覆盖轴缩放）
            if (seg.kind === "seal") {
              const lump = seg.lumpMm ?? 0;
              info.mesh.scale.set(
                run.beadWidth * 0.62,
                run.beadHeight * 0.62,
                Math.max(run.beadWidth * 0.42, lump),
              );
            } else {
              const r = Math.min(
                6,
                Math.max(1.6, Math.cbrt((3 * seg.volumeMm3) / (4 * Math.PI)) * 0.85),
              );
              info.mesh.scale.set(r, r * 0.82, r);
            }
          } else {
            info.mesh.visible = true;
            const f = 0.25 + 0.75 * ((t - seg.tStart) / Math.max(1e-6, seg.duration));
            info.mesh.scale.multiplyScalar(1); // 占位，下面按类型缩放
            if (seg.kind === "seal") {
              const lump = (seg.lumpMm ?? 0) * f;
              info.mesh.scale.set(
                run.beadWidth * 0.62 * f + run.beadWidth * 0.2,
                run.beadHeight * 0.62 * f + run.beadHeight * 0.2,
                Math.max(run.beadWidth * 0.42, lump),
              );
            } else {
              const r = Math.min(
                6,
                Math.max(1.6, Math.cbrt((3 * seg.volumeMm3 * f) / (4 * Math.PI)) * 0.85),
              );
              info.mesh.scale.set(r, r * 0.82, r);
            }
          }
        }
        const nozzleState = nozzlePositionAt(t);
        nozzle.visible = true;
        nozzle.position.set(
          nozzleState.p.x,
          nozzleState.p.y + run.beadHeight * 0.5 + 1.5,
          nozzleState.p.z,
        );
        flowDot.visible = nozzleState.extruding;
      };

      apiRef.current = {
        setTime: (t) => {
          currentTime = t;
          applyTime();
        },
        setFocus: (id) => {
          focusId = id;
          applyFocus();
        },
      };
      applyTime();
      applyFocus();

      const resize = () => {
        const width = element.clientWidth;
        const height = element.clientHeight;
        camera.aspect = width / Math.max(1, height);
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(element);
      resize();

      let frame = 0;
      const render = () => {
        controls.update();
        markerGroup.children.forEach((m, i) => {
          m.rotation.y += 0.01 + i * 0.002;
        });
        renderer.render(scene, camera);
        frame = requestAnimationFrame(render);
      };
      render();

      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        controls.dispose();
        beadInfos.forEach((info) => (info.mesh.material as THREE.Material).dispose());
        blobInfos.forEach((info) => (info.mesh.material as THREE.Material).dispose());
        lineMaterials.forEach((m) => m.dispose());
        disposableGeos.forEach((g) => g.dispose());
        plateMat.dispose();
        ghostMat.dispose();
        bandMat.dispose();
        markerMat.dispose();
        metalMat.dispose();
        tipMat.dispose();
        renderer.dispose();
        renderer.domElement.remove();
        apiRef.current = null;
      };
    }, [run, form]);

    return (
      <div
        ref={host}
        className="print-scene"
        role="img"
        aria-label="湿泥打印路线三维预览：可见每一段实际泥条、接头、等待与缺陷标记"
      >
        {unavailable && (
          <p className="scene-error">
            此设备未启用 WebGL。参数、路线分段、物料核对与逐段回看仍可在下方面板使用。
          </p>
        )}
      </div>
    );
  },
);
