import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FormDraft, PrintArtifact } from "@/shared/types";
import { latheProfile, radiusAt } from "../lib/geometry";
import { printedLatheProfile } from "@/features/print/lib/printedProfile";
interface Props {
  form: FormDraft;
  color: string;
  shrinkage?: number;
  distortion?: number;
  cracking?: number;
  flow?: number;
  compact?: boolean;
  /** 湿泥打印移交的真实坯体；存在时轮廓与层纹来自实际泥条而非理想车削 */
  print?: PrintArtifact | null;
}
export function VesselScene({
  form,
  color,
  shrinkage = 0,
  distortion = 0,
  cracking = 0,
  flow = 0,
  compact = false,
  print = null,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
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
    camera.position.set(280, 205, 400);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, form.height * 0.42, 0);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 180;
    controls.maxDistance = 750;
    controls.maxPolarAngle = Math.PI * 0.49;
    const material = new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.26,
      metalness: 0,
      clearcoat: 0.68,
      clearcoatRoughness: 0.18,
      side: THREE.DoubleSide,
    });
    const profilePoints = print
      ? printedLatheProfile(print, form, shrinkage, distortion)
      : latheProfile(form, shrinkage, distortion);
    const geometry = new THREE.LatheGeometry(
      profilePoints.map(([x, y]) => new THREE.Vector2(x, y)),
      112,
    );
    const vessel = new THREE.Mesh(geometry, material);
    vessel.castShadow = true;
    vessel.receiveShadow = true;
    scene.add(vessel);
    const lines: THREE.Line[] = [];
    const printGeometries: THREE.BufferGeometry[] = [];
    const printMaterials: THREE.Material[] = [];
    const scale = 1 - shrinkage;

    // 真实打印层纹：每层泥条留下一道环向棱线，烧后依旧保留
    if (print) {
      const ridgeMaterial = new THREE.LineBasicMaterial({
        color: "#5d4632",
        transparent: true,
        opacity: 0.32,
      });
      printMaterials.push(ridgeMaterial);
      print.layers.forEach((layer) => {
        const warp = 1 + distortion * Math.sin(layer.h * Math.PI);
        const r =
          (layer.rMid + layer.beadWidth / 2) * scale * warp + 0.22;
        const y = layer.yActual * scale;
        const vertices: THREE.Vector3[] = [];
        for (let j = 0; j < 112; j++) {
          const theta = (j / 112) * Math.PI * 2;
          vertices.push(
            new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r),
          );
        }
        const ringGeo = new THREE.BufferGeometry().setFromPoints(vertices);
        printGeometries.push(ringGeo);
        const ring = new THREE.LineLoop(ringGeo, ridgeMaterial);
        scene.add(ring);
      });
      // 起停接头接缝竖线（圈外接头已剥除，器壁上只留环缝方位痕）
      const seamMaterial = new THREE.LineBasicMaterial({
        color: "#4f3a29",
        transparent: true,
        opacity: 0.4,
      });
      printMaterials.push(seamMaterial);
      const thetaJ = (print.jointAngleDeg * Math.PI) / 180;
      const seamVertices: THREE.Vector3[] = [];
      for (let j = 0; j <= 60; j++) {
        const h = j / 60;
        const y = h * form.height * scale;
        const r =
          radiusAt(form, h) * scale * (1 + distortion * Math.sin(h * Math.PI)) +
          0.35;
        seamVertices.push(
          new THREE.Vector3(Math.sin(thetaJ) * r, y, Math.cos(thetaJ) * r),
        );
      }
      const seamGeo = new THREE.BufferGeometry().setFromPoints(seamVertices);
      printGeometries.push(seamGeo);
      scene.add(new THREE.Line(seamGeo, seamMaterial));
      // 封合瘤与最严重变形点以同釉料材质的鼓包保留在烧后形体上
      const lumpLayers = [...print.layers]
        .map((layer, index) => ({ layer, index }))
        .filter((item) => item.layer.lump > 0.9)
        .sort((a, b) => b.layer.lump - a.layer.lump)
        .slice(0, 6);
      const lumpGeo = new THREE.SphereGeometry(1, 18, 14);
      printGeometries.push(lumpGeo);
      lumpLayers.forEach(({ layer }) => {
        const lump = layer.lump * scale;
        const blob = new THREE.Mesh(lumpGeo, material);
        const theta = thetaJ;
        const r =
          (layer.rMid + layer.beadWidth / 2) * scale + lump * 0.25;
        blob.position.set(
          Math.sin(theta) * r,
          layer.yActual * scale,
          Math.cos(theta) * r,
        );
        blob.scale.set(lump * 0.9, lump * 0.7, lump * 1.05);
        blob.castShadow = true;
        scene.add(blob);
      });
    }
    // Defect marks follow the fired surface; identical inputs yield identical marks.
    const crackMaterial = new THREE.LineBasicMaterial({
      color: "#473e33",
      transparent: true,
      opacity: 0.65,
    });
    for (let k = 0; k < Math.floor(cracking * 22); k++) {
      const vertices = [];
      const angle = k * 2.3999;
      for (let j = 0; j < 15; j++) {
        const h = Math.min(0.96, 0.12 + (k % 5) * 0.13 + j * 0.017);
        const theta = angle + Math.sin(j * 1.7 + k) * 0.025;
        const r =
          radiusAt(form, h) * scale * (1 + distortion * Math.sin(h * Math.PI)) +
          0.25;
        vertices.push(
          new THREE.Vector3(
            Math.sin(theta) * r,
            h * form.height * scale,
            Math.cos(theta) * r,
          ),
        );
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(vertices),
        crackMaterial,
      );
      scene.add(line);
      lines.push(line);
    }
    const dripMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(0.65),
      transparent: true,
      opacity: 0.65,
    });
    for (let k = 0; k < Math.floor(flow * 16); k++) {
      const vertices = [];
      for (let j = 0; j < 28; j++) {
        const h = 0.8 - j * (0.008 + flow * 0.009);
        const theta = k * 2.3999 + Math.sin(j / 6) * 0.02;
        const r =
          radiusAt(form, h) * scale * (1 + distortion * Math.sin(h * Math.PI)) +
          0.5;
        vertices.push(
          new THREE.Vector3(
            Math.sin(theta) * r,
            h * form.height * scale,
            Math.cos(theta) * r,
          ),
        );
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(vertices),
        dripMaterial,
      );
      scene.add(line);
      lines.push(line);
    }
    scene.add(new THREE.HemisphereLight("#fff8e9", "#8d8878", 3));
    const light = new THREE.DirectionalLight("#fff5df", 4);
    light.position.set(-180, 350, 220);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.left = -250;
    light.shadow.camera.right = 250;
    light.shadow.camera.top = 250;
    light.shadow.camera.bottom = -250;
    scene.add(light);
    const rim = new THREE.DirectionalLight("#cbe2e6", 2);
    rim.position.set(150, 180, -150);
    scene.add(rim);
    const pedestalGeometry = new THREE.CylinderGeometry(100, 102, 9, 96);
    const pedestalMaterial = new THREE.MeshStandardMaterial({
      color: "#ded6c8",
      roughness: 0.95,
    });
    const pedestal = new THREE.Mesh(pedestalGeometry, pedestalMaterial);
    pedestal.position.y = -5;
    pedestal.receiveShadow = true;
    scene.add(pedestal);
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
      renderer.render(scene, camera);
      frame = requestAnimationFrame(render);
    };
    render();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      geometry.dispose();
      material.dispose();
      pedestalGeometry.dispose();
      pedestalMaterial.dispose();
      lines.forEach((line) => line.geometry.dispose());
      crackMaterial.dispose();
      dripMaterial.dispose();
      printGeometries.forEach((g) => g.dispose());
      printMaterials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [form, color, shrinkage, distortion, cracking, flow, print]);
  return (
    <div
      ref={host}
      className={`vessel-scene ${compact ? "compact" : ""}`}
      role="img"
      aria-label="可拖动旋转的陶瓷三维预览"
    >
      {unavailable && (
        <p className="scene-error">
          此设备未启用 WebGL。仍可使用剖面、参数与烧成记录。
        </p>
      )}
    </div>
  );
}
