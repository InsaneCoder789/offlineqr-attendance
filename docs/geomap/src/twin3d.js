/*
 * Classroom digital twin, built with Three.js (physically based materials, real shadows, image based lighting).
 * The room is empty: no people. Geometry comes from room-model.js; dimensions are estimates until measured.
 * Axes: x across the room, z from the front wall (screen and doors) to the back wall, y up. Units are metres.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import RoomModel from "../room-model.js";

const room = RoomModel.buildRoom();
const C = room.cfg;
const W = C.width, L = C.length, H = C.height;

/* ------------------------------------------------------------------ helpers */
function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function canvasTex(w, h, draw, rx = 1, ry = 1, srgb = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function speckle(g, w, h, n, seed, a = 0.06, size = 1.5) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const v = r() > 0.5 ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},${r() * a})`;
    g.fillRect(r() * w, r() * h, size, size);
  }
}
const std = (o) => new THREE.MeshStandardMaterial(o);
const phys = (o) => new THREE.MeshPhysicalMaterial(o);
function box(w, h, d, material, x, y, z, parent, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function rbox(w, h, d, r, material, x, y, z, parent) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function cyl(rt, rb, h, seg, material, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; if (parent) parent.add(m); return m;
}

/* ------------------------------------------------------------------ renderer, scene, camera */
const canvas = document.getElementById("stage");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;
scene.background = canvasTex(8, 512, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, "#7fb2e0"); gr.addColorStop(0.55, "#cfe4f3"); gr.addColorStop(0.62, "#f4f1e6"); gr.addColorStop(1, "#9aa78a");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}, 1, 1);
scene.background.wrapS = scene.background.wrapT = THREE.ClampToEdgeWrapping;

const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 120);

/* ------------------------------------------------------------------ materials */
const floorTex = canvasTex(1024, 1024, (g, w, h) => {
  const r = rng(11);
  g.fillStyle = "#b9b3a5"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const v = 0.93 + r() * 0.1;
    g.fillStyle = `rgb(${Math.round(210 * v)},${Math.round(204 * v)},${Math.round(190 * v)})`;
    g.fillRect(i * 512 + 2, j * 512 + 2, 508, 508);
    // faint vein marks of a vitrified tile
    g.strokeStyle = "rgba(120,110,95,0.10)"; g.lineWidth = 1.2;
    for (let k = 0; k < 7; k++) {
      g.beginPath(); let x = i * 512 + r() * 512, y = j * 512 + r() * 512; g.moveTo(x, y);
      for (let s = 0; s < 6; s++) { x += (r() - 0.4) * 90; y += (r() - 0.5) * 90; g.lineTo(x, y); }
      g.stroke();
    }
  }
  speckle(g, w, h, 9000, 3, 0.1, 1.6);
  g.strokeStyle = "#8b8678"; g.lineWidth = 4;
  g.strokeRect(0, 0, w, h); g.beginPath(); g.moveTo(512, 0); g.lineTo(512, h); g.moveTo(0, 512); g.lineTo(w, 512); g.stroke();
}, W / 1.2, L / 1.2);
const floorMat = phys({ map: floorTex, roughness: 0.28, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.2 });

const wallTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = "#ece7da"; g.fillRect(0, 0, w, h);
  speckle(g, w, h, 14000, 5, 0.07, 2);
}, 0.5, 0.5);
const wallMat = std({ map: wallTex, roughness: 0.92, color: 0xffffff });
const skirtMat = std({ color: 0x9a9a95, roughness: 0.6 });

const ceilTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#f2f1ec"; g.fillRect(0, 0, w, h);
  const r = rng(9);
  for (let i = 0; i < 380; i++) { g.fillStyle = `rgba(150,150,140,${0.12 + r() * 0.12})`; g.fillRect(r() * w, r() * h, 2, 2); }
  g.strokeStyle = "#c9c8c0"; g.lineWidth = 5; g.strokeRect(0, 0, w, h);
  g.strokeStyle = "#ffffff"; g.lineWidth = 1.2; g.strokeRect(3, 3, w - 6, h - 6);
}, W / 0.6, L / 0.6);
const ceilMat = std({ map: ceilTex, roughness: 0.95, side: THREE.DoubleSide });

const navy = phys({ color: 0x16224a, roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.35 });
const greyPanel = std({ color: 0x8a8d93, roughness: 0.55 });
const steel = std({ color: 0x3b3e44, roughness: 0.38, metalness: 0.85 });
const chrome = std({ color: 0xc8cbd0, roughness: 0.2, metalness: 1 });
const woodTex = canvasTex(256, 512, (g, w, h) => {
  const r = rng(21);
  g.fillStyle = "#8d5d38"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 160; i++) {
    const x = r() * w; g.strokeStyle = `rgba(${60 + r() * 40},${35 + r() * 20},${20},${0.1 + r() * 0.22})`; g.lineWidth = 0.8 + r() * 1.8;
    g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + (r() - 0.5) * 30, h * 0.3, x + (r() - 0.5) * 30, h * 0.7, x + (r() - 0.5) * 20, h); g.stroke();
  }
}, 1, 1);
const woodMat = std({ map: woodTex, roughness: 0.5 });
const darkWood = std({ color: 0x4a2f1c, roughness: 0.55 });
const alu = std({ color: 0xb9bcc2, roughness: 0.35, metalness: 0.9 });
const glassMat = phys({ color: 0xd8ecf7, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.22, envMapIntensity: 1.6, side: THREE.DoubleSide });
const whiteGloss = phys({ color: 0xf8f8f6, roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.15 });
const plasticWhite = std({ color: 0xeeeeea, roughness: 0.5 });
const emissiveWhite = std({ color: 0xffffff, emissive: 0xfff4de, emissiveIntensity: 2.2, roughness: 0.4 });
const curtainTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#cfc4a9"; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 3) { g.fillStyle = `rgba(90,80,60,${0.04 + ((x * 7) % 5) * 0.012})`; g.fillRect(x, 0, 1, h); }
  speckle(g, w, h, 4000, 31, 0.08, 1.2);
}, 1, 1);
const curtainMat = std({ map: curtainTex, roughness: 0.95, side: THREE.DoubleSide });

/* ------------------------------------------------------------------ shell: floor, ceiling, walls with openings */
const shell = new THREE.Group(); scene.add(shell);
const ceilingGroup = new THREE.Group(); scene.add(ceilingGroup);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L), floorMat);
floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, L / 2); floor.receiveShadow = true; shell.add(floor);
// slab under and around the room so the view from outside has something to stand on
const slab = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), std({ color: 0x8c9a7a, roughness: 1 }));
slab.rotation.x = -Math.PI / 2; slab.position.set(W / 2, -0.4, L / 2); slab.receiveShadow = true; scene.add(slab);

const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, L), ceilMat);
ceiling.rotation.x = Math.PI / 2; ceiling.position.set(W / 2, H, L / 2); ceiling.receiveShadow = true; ceilingGroup.add(ceiling);

const WALL_T = 0.23;
const frames = {
  front: { pos: [0, 0, 0], ry: 0, len: W },
  back: { pos: [W, 0, L], ry: Math.PI, len: W },
  left: { pos: [0, 0, L], ry: Math.PI / 2, len: L },
  right: { pos: [W, 0, 0], ry: -Math.PI / 2, len: L },
};
const uFor = { front: (x) => x, back: (x) => W - x, left: (z) => L - z, right: (z) => z };
const WIN_V0 = 0.95, WIN_V1 = 2.55;
const holes = { front: [], back: [], left: [], right: [] };
const dv = room.cfg;
const doorU = [W / 2 - 2.2, W / 2 + 2.2];
doorU.forEach((u) => holes.front.push({ u0: u - 0.55, u1: u + 0.55, v0: 0, v1: 2.2 }));
const winDefs = [
  { wall: "back", u: uFor.back(W / 2 - 2.0), w: 1.3 }, { wall: "back", u: uFor.back(W / 2 + 2.0), w: 1.3 },
  { wall: "right", u: uFor.right(7.0), w: 1.4 }, { wall: "right", u: uFor.right(9.3), w: 1.4 }, { wall: "right", u: uFor.right(11.6), w: 1.4 },
  { wall: "left", u: uFor.left(11.8), w: 1.4 },
];
winDefs.forEach((d) => holes[d.wall].push({ u0: d.u - d.w / 2, u1: d.u + d.w / 2, v0: WIN_V0, v1: WIN_V1 }));

const wallGroups = {};
for (const name of Object.keys(frames)) {
  const f = frames[name];
  const g = new THREE.Group(); g.position.set(...f.pos); g.rotation.y = f.ry; scene.add(g); wallGroups[name] = g;
  const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(f.len, 0); s.lineTo(f.len, H); s.lineTo(0, H); s.closePath();
  for (const o of holes[name]) {
    const p = new THREE.Path(); p.moveTo(o.u0, o.v0); p.lineTo(o.u0, o.v1); p.lineTo(o.u1, o.v1); p.lineTo(o.u1, o.v0); p.closePath(); s.holes.push(p);
  }
  const geo = new THREE.ExtrudeGeometry(s, { depth: WALL_T, bevelEnabled: false });
  geo.translate(0, 0, -WALL_T);
  const m = new THREE.Mesh(geo, wallMat); m.castShadow = true; m.receiveShadow = true; g.add(m);
  // skirting, broken at the door openings
  const gaps = holes[name].filter((o) => o.v0 === 0).sort((a, b) => a.u0 - b.u0);
  let cur = 0;
  for (const o of [...gaps, { u0: f.len, u1: f.len }]) {
    if (o.u0 > cur) box(o.u0 - cur, 0.1, 0.014, skirtMat, (cur + o.u0) / 2, 0.05, 0.007, g, false);
    cur = o.u1;
  }
  g.userData.fixtures = g;
}
// Ceiling cornice
const cornice = new THREE.Group(); ceilingGroup.add(cornice);
box(W, 0.06, 0.06, plasticWhite, W / 2, H - 0.03, 0.03, cornice, false); box(W, 0.06, 0.06, plasticWhite, W / 2, H - 0.03, L - 0.03, cornice, false);
box(0.06, 0.06, L, plasticWhite, 0.03, H - 0.03, L / 2, cornice, false); box(0.06, 0.06, L, plasticWhite, W - 0.03, H - 0.03, L / 2, cornice, false);

/* ------------------------------------------------------------------ windows and curtains */
function windowUnit(wall, u, w) {
  const g = wallGroups[wall];
  const h = WIN_V1 - WIN_V0, cy = (WIN_V0 + WIN_V1) / 2, ft = 0.055, dpt = 0.1;
  const f = new THREE.Group(); f.position.set(u, 0, -0.08); g.add(f);
  box(w + 0.02, ft, dpt, alu, 0, WIN_V0 + ft / 2, 0, f); box(w + 0.02, ft, dpt, alu, 0, WIN_V1 - ft / 2, 0, f);
  box(ft, h, dpt, alu, -w / 2 + ft / 2, cy, 0, f); box(ft, h, dpt, alu, w / 2 - ft / 2, cy, 0, f);
  box(ft * 0.9, h, dpt * 0.8, alu, 0, cy, 0.01, f);                      // centre mullion
  box(w, ft * 0.8, dpt * 0.8, alu, 0, WIN_V0 + h * 0.72, 0.01, f);        // transom
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(w - ft * 2, h - ft * 2), glassMat); pane.position.set(0, cy, 0); f.add(pane);
  // sill on the inside
  box(w + 0.16, 0.035, 0.24, std({ color: 0xd9d4c6, roughness: 0.4 }), u, WIN_V0 - 0.015, 0.04, g, false);
  // sliding sash handle
  box(0.02, 0.1, 0.02, chrome, u + 0.04, cy - 0.1, 0.05, g, false);
}
function curtainPanel(width, height, seed) {
  const seg = Math.max(24, Math.round(width * 46));
  const geo = new THREE.PlaneGeometry(width, height, seg, 1);
  const p = geo.attributes.position, r = rng(seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, Math.sin(x * 26 + 0.4) * 0.035 + Math.sin(x * 11 + y * 0.9) * 0.01);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, curtainMat); m.castShadow = true; m.receiveShadow = true; return m;
}
winDefs.forEach((d, i) => {
  windowUnit(d.wall, d.u, d.w);
  const g = wallGroups[d.wall];
  const top = WIN_V1 + 0.18, bottom = WIN_V0 - 0.14, hh = top - bottom;
  const pw = 0.62;
  // rod
  const rod = cyl(0.012, 0.012, d.w + 0.9, 10, chrome, d.u, top + 0.04, 0.1, g); rod.rotation.z = Math.PI / 2;
  for (const s of [-1, 1]) {
    const c = curtainPanel(pw, hh, 40 + i * 2 + (s > 0 ? 1 : 0));
    c.position.set(d.u + s * (d.w / 2 + 0.02 - pw / 2 + 0.2), bottom + hh / 2, 0.12); g.add(c);
    cyl(0.02, 0.02, 0.02, 10, chrome, d.u + s * (d.w / 2 + 0.4), top + 0.04, 0.1, g);
  }
});

/* ------------------------------------------------------------------ front wall: doors, screen, speakers, switchboard, clock */
{
  const g = wallGroups.front;
  doorU.forEach((u, i) => {
    const frameMat = darkWood;
    box(0.07, 2.22, 0.2, frameMat, u - 0.575, 1.11, -0.09, g); box(0.07, 2.22, 0.2, frameMat, u + 0.575, 1.11, -0.09, g);
    box(1.22, 0.07, 0.2, frameMat, u, 2.235, -0.09, g);
    const leaf = box(1.08, 2.2, 0.045, woodMat, u, 1.1, -0.06, g); leaf.material = woodMat;
    // panels on the leaf
    for (const py of [0.62, 1.58]) { box(0.8, 0.8, 0.012, std({ color: 0x7c4f2d, roughness: 0.55 }), u, py, -0.033, g, false); }
    // handle and plate
    box(0.04, 0.2, 0.012, chrome, u + (i ? -0.46 : 0.46), 1.0, -0.03, g, false);
    const lever = cyl(0.012, 0.012, 0.13, 10, chrome, u + (i ? -0.41 : 0.41), 1.0, -0.01, g); lever.rotation.z = Math.PI / 2;
    box(0.9, 0.18, 0.01, alu, u, 0.12, -0.034, g, false);
    // transom light above door
  });
  // projector screen
  const sx = W / 2, sw = 2.3, sh = 1.4, sy = 1.72;
  box(sw + 0.08, sh + 0.08, 0.02, std({ color: 0x15161a, roughness: 0.7 }), sx, sy, 0.012, g, false);
  box(sw, sh, 0.012, std({ color: 0xf6f6f2, roughness: 0.8 }), sx, sy, 0.024, g, false);
  const casing = cyl(0.05, 0.05, sw + 0.12, 16, std({ color: 0xe6e6e2, roughness: 0.4 }), sx, sy + sh / 2 + 0.1, 0.07, g); casing.rotation.z = Math.PI / 2;
  // wall clock
  const clockTex = canvasTex(256, 256, (c) => {
    c.fillStyle = "#f9f9f6"; c.beginPath(); c.arc(128, 128, 120, 0, 7); c.fill();
    c.strokeStyle = "#222"; c.lineWidth = 3;
    for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; c.beginPath(); c.moveTo(128 + Math.sin(a) * 102, 128 - Math.cos(a) * 102); c.lineTo(128 + Math.sin(a) * 114, 128 - Math.cos(a) * 114); c.stroke(); }
    c.lineWidth = 6; c.beginPath(); c.moveTo(128, 128); c.lineTo(128 + Math.sin(0.9) * 62, 128 - Math.cos(0.9) * 62); c.stroke();
    c.lineWidth = 4; c.beginPath(); c.moveTo(128, 128); c.lineTo(128 + Math.sin(3.4) * 88, 128 - Math.cos(3.4) * 88); c.stroke();
  });
  const clock = new THREE.Mesh(new THREE.CircleGeometry(0.17, 40), std({ map: clockTex, roughness: 0.4 })); clock.position.set(sx + 2.0, 2.65, 0.02); g.add(clock);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.014, 10, 40), std({ color: 0x222, roughness: 0.4 })); rim.position.set(sx + 2.0, 2.65, 0.02); g.add(rim);
  // switchboard next to the left door
  const swx = W / 2 - 3.15;
  box(0.34, 0.26, 0.03, plasticWhite, swx, 1.3, 0.015, g, false);
  for (let k = 0; k < 6; k++) box(0.03, 0.045, 0.014, std({ color: 0xdadad5, roughness: 0.4 }), swx - 0.12 + (k % 3) * 0.06 + (k > 2 ? 0.0 : 0), 1.36 - Math.floor(k / 3) * 0.1, 0.034, g, false);
}

/* speakers */
function speaker(x, y, z, face) {
  const sp = new THREE.Group();
  rbox(0.22, 0.34, 0.2, 0.02, std({ color: 0xe9e8e3, roughness: 0.5 }), 0, 0, 0, sp);
  const grille = new THREE.Mesh(new THREE.CircleGeometry(0.075, 28), std({ color: 0x2a2a2c, roughness: 0.8, metalness: 0.3 })); grille.position.set(0, -0.03, 0.102); sp.add(grille);
  const tw = new THREE.Mesh(new THREE.CircleGeometry(0.025, 20), std({ color: 0x2a2a2c, roughness: 0.8 })); tw.position.set(0, 0.11, 0.102); sp.add(tw);
  sp.position.set(x, y, z); sp.rotation.y = face; scene.add(sp);
}
speaker(0.3, 2.62, 0.14, 0.42); speaker(W - 0.3, 2.62, 0.14, -0.42);
speaker(0.12, 2.75, 6.6, Math.PI / 2); speaker(W - 0.12, 2.75, 6.6, -Math.PI / 2);

/* ------------------------------------------------------------------ whiteboard on the left wall */
{
  const g = wallGroups.left;
  const u0 = uFor.left(4.6), u1 = uFor.left(0.7), bw = u1 - u0, cx = (u0 + u1) / 2;
  box(bw + 0.08, 1.4 + 0.08, 0.02, alu, cx, 1.6, 0.011, g);
  const boardTex = canvasTex(512, 256, (c, w, h) => {
    c.fillStyle = "#f6f7f5"; c.fillRect(0, 0, w, h);
    const r = rng(77); for (let i = 0; i < 14; i++) { c.strokeStyle = `rgba(190,190,195,${0.12 + r() * 0.1})`; c.lineWidth = 6 + r() * 10; c.beginPath(); c.moveTo(r() * w, r() * h); c.lineTo(r() * w, r() * h); c.stroke(); }
  });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(bw, 1.4), phys({ map: boardTex, roughness: 0.22, clearcoat: 0.5, clearcoatRoughness: 0.18 }));
  board.position.set(cx, 1.6, 0.023); board.receiveShadow = true; g.add(board);
  box(bw * 0.9, 0.04, 0.07, alu, cx, 0.88, 0.06, g);
  for (const k of [-0.5, 0.0, 0.4]) { const mk = cyl(0.009, 0.009, 0.12, 8, std({ color: 0x1c3c8c, roughness: 0.4 }), cx + k * 0.9, 0.915, 0.07, g); mk.rotation.z = Math.PI / 2; }
}

/* ------------------------------------------------------------------ desks and benches */
const desksGroup = new THREE.Group(); scene.add(desksGroup);
const benchMat = std({ color: 0x2a3560, roughness: 0.5 });
for (const d of room.desks) {
  const len = d.x1 - d.x0, cx = (d.x0 + d.x1) / 2, depth = C.deskDepth;
  const g = new THREE.Group(); desksGroup.add(g);
  rbox(len, C.deskThick, depth, 0.012, navy, cx, C.deskTop - C.deskThick / 2, d.z, g);
  // modesty panel on the front, and end panels
  box(len - 0.1, 0.42, 0.018, greyPanel, cx, C.deskTop - C.deskThick - 0.21, d.zFront + 0.03, g);
  for (const sx of [d.x0 + 0.06, d.x1 - 0.06]) {
    box(0.025, C.deskTop - C.deskThick, depth - 0.06, greyPanel, sx, (C.deskTop - C.deskThick) / 2, d.z, g);
  }
  // under-desk book shelf
  box(len - 0.14, 0.014, depth - 0.1, std({ color: 0x777a80, roughness: 0.6 }), cx, 0.38, d.z + 0.02, g, false);
  // leg feet
  for (const sx of [d.x0 + 0.06, d.x1 - 0.06]) for (const sz of [d.zFront + 0.08, d.zBack - 0.08]) box(0.045, 0.02, 0.045, steel, sx, 0.01, sz, g, false);
  // bench behind: a long plank on steel legs
  const bz = d.z + depth / 2 + C.benchGap + C.benchDepth / 2;
  rbox(len, 0.04, C.benchDepth, 0.012, benchMat, cx, C.benchHeight, bz, g);
  for (const sx of [d.x0 + 0.18, d.x1 - 0.18, cx]) for (const sz of [bz - 0.09, bz + 0.09]) box(0.035, C.benchHeight - 0.02, 0.035, steel, sx, (C.benchHeight - 0.02) / 2, sz, g);
  box(len - 0.3, 0.025, 0.025, steel, cx, 0.16, bz, g, false);
}

/* teacher area */
{
  const t = room.features.teacherTable;
  const g = new THREE.Group(); scene.add(g);
  rbox(t.w, 0.04, t.d, 0.01, woodMat, t.x, t.h, t.z, g);
  box(t.w - 0.1, 0.5, 0.02, std({ color: 0x8f6a46, roughness: 0.6 }), t.x, t.h - 0.3, t.z + t.d / 2 - 0.05, g);
  box(0.04, t.h, t.d - 0.06, std({ color: 0x8f6a46, roughness: 0.6 }), t.x - t.w / 2 + 0.05, t.h / 2, t.z, g);
  box(0.04, t.h, t.d - 0.06, std({ color: 0x8f6a46, roughness: 0.6 }), t.x + t.w / 2 - 0.05, t.h / 2, t.z, g);
  // chair
  const c = room.features.teacherChair, cg = new THREE.Group(); cg.position.set(c.x, 0, c.z); cg.rotation.y = -0.5; scene.add(cg);
  rbox(0.46, 0.06, 0.46, 0.02, std({ color: 0x222428, roughness: 0.7 }), 0, 0.46, 0, cg);
  rbox(0.44, 0.5, 0.06, 0.02, std({ color: 0x222428, roughness: 0.7 }), 0, 0.76, 0.22, cg);
  for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) cyl(0.014, 0.014, 0.44, 8, steel, x, 0.22, z, cg);
  // bin
  const b = room.features.bin; cyl(0.17, 0.14, 0.4, 20, std({ color: 0x2f5a3a, roughness: 0.6 }), b.x, 0.2, b.z, scene);
}

/* ------------------------------------------------------------------ ceiling fittings */
const f = room.features;
// light panels (600x600 LED troffers) along the aisles
const panelPositions = [];
for (const x of [3.5, 6.8]) for (let k = 0; k < 6; k++) panelPositions.push([x, 1.5 + k * 2.0]);
for (const [x, z] of panelPositions) {
  box(0.62, 0.012, 0.62, plasticWhite, x, H - 0.006, z, ceilingGroup, false);
  box(0.56, 0.01, 0.56, emissiveWhite, x, H - 0.015, z, ceilingGroup, false);
}
// long slotted vent grilles
const ventTex = canvasTex(64, 256, (g, w, h) => {
  g.fillStyle = "#e9e8e2"; g.fillRect(0, 0, w, h);
  g.fillStyle = "#3f4044"; for (let y = 6; y < h; y += 16) g.fillRect(4, y, w - 8, 7);
}, 1, 1);
for (const b of f.ventBands) {
  const w = b.x1 - b.x0, len = L - 2.0;
  const geo = new THREE.PlaneGeometry(w, len); const m = new THREE.Mesh(geo, std({ map: (() => { const t = ventTex.clone(); t.needsUpdate = true; t.repeat.set(1, len / 0.8); return t; })(), roughness: 0.6 }));
  m.rotation.x = Math.PI / 2; m.position.set((b.x0 + b.x1) / 2, H - 0.004, L / 2); ceilingGroup.add(m);
  box(w + 0.05, 0.02, len + 0.05, plasticWhite, (b.x0 + b.x1) / 2, H - 0.012, L / 2, ceilingGroup, false).scale.y = 0.4;
}
// access hatch
box(0.66, 0.015, 0.66, std({ color: 0xe7e6e0, roughness: 0.5 }), f.hatch.x, H - 0.008, f.hatch.z, ceilingGroup, false);
box(0.6, 0.012, 0.6, std({ color: 0xf5f4f0, roughness: 0.5 }), f.hatch.x, H - 0.016, f.hatch.z, ceilingGroup, false);
// projector on a drop rod
{
  const p = f.projector;
  cyl(0.02, 0.02, H - p.y, 8, steel, p.x, (H + p.y) / 2, p.z, ceilingGroup);
  rbox(0.36, 0.11, 0.3, 0.02, std({ color: 0xf0efea, roughness: 0.4 }), p.x, p.y - 0.06, p.z, ceilingGroup);
  const lens = cyl(0.04, 0.04, 0.06, 20, std({ color: 0x111317, roughness: 0.1, metalness: 0.6 }), p.x - 0.05, p.y - 0.06, p.z - 0.17, ceilingGroup); lens.rotation.x = Math.PI / 2;
}
// ceiling fans
const fans = [];
for (const fp of f.fans) {
  const fg = new THREE.Group(); fg.position.set(fp.x, H, fp.z); ceilingGroup.add(fg);
  cyl(0.025, 0.025, 0.28, 10, std({ color: 0xe9e8e3, roughness: 0.4 }), 0, -0.14, 0, fg);
  cyl(0.07, 0.07, 0.03, 20, std({ color: 0xe9e8e3, roughness: 0.4 }), 0, -0.01, 0, fg);
  const rotor = new THREE.Group(); rotor.position.y = -0.3; fg.add(rotor);
  cyl(0.11, 0.11, 0.07, 24, std({ color: 0xe9e8e3, roughness: 0.4 }), 0, 0, 0, rotor);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2, arm = new THREE.Group(); arm.rotation.y = a; rotor.add(arm);
    const blade = new THREE.Mesh(new RoundedBoxGeometry(0.58, 0.012, 0.13, 2, 0.006), std({ color: 0xe6e3da, roughness: 0.5 }));
    blade.position.set(0.5, 0, 0); blade.rotation.z = 0.06; blade.castShadow = true; arm.add(blade);
    box(0.18, 0.012, 0.03, steel, 0.15, 0.0, 0, arm, false);
  }
  fans.push(rotor);
}

/* ------------------------------------------------------------------ lighting */
scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x8a7d66, 0.4));
const ceilLights = [];
for (let k = 0; k < 6; k++) {
  const pl = new THREE.PointLight(0xfff1dc, 9, 0, 2); pl.position.set(W / 2, H - 0.3, 1.5 + k * 2.0); ceilingGroup.add(pl); ceilLights.push(pl);
}
for (const [x, z] of [[3.5, 3.5], [3.5, 9.5], [6.8, 3.5], [6.8, 9.5]]) {
  const pl = new THREE.PointLight(0xfff1dc, 4.5, 0, 2); pl.position.set(x, H - 0.3, z); ceilingGroup.add(pl); ceilLights.push(pl);
}
const sun = new THREE.DirectionalLight(0xfff0d6, 2.6);
sun.position.set(W + 9, 7.5, L + 5); sun.target.position.set(W / 2, 0.8, L / 2); scene.add(sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 40 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3;
const daylight = new THREE.DirectionalLight(0xdbe8ff, 0.5); daylight.position.set(-4, 6, L / 2); scene.add(daylight, daylight.target); daylight.target.position.set(W / 2, 1, L / 2);

/* ------------------------------------------------------------------ analysis layers: grid, seat zones, access points */
const layers = { grid: new THREE.Group(), seats: new THREE.Group(), aps: new THREE.Group() };
Object.values(layers).forEach((g) => { g.visible = false; scene.add(g); });
{
  const mat = new THREE.LineBasicMaterial({ color: 0x1e7fd8, transparent: true, opacity: 0.85 });
  const pts = [];
  for (let x = 0; x <= W + 0.001; x += C.gridCell) pts.push(x, 0.012, 0, x, 0.012, L);
  for (let z = 0; z <= L + 0.001; z += C.gridCell) pts.push(0, 0.012, z, W, 0.012, z);
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  layers.grid.add(new THREE.LineSegments(geo, mat));
  const letters = "ABCDEFGHIJ";
  for (let i = 0; i < Math.ceil(W / C.gridCell); i++) for (let j = 0; j < Math.ceil(L / C.gridCell); j++) {
    const tex = canvasTex(128, 64, (g, w, h) => { g.fillStyle = "rgba(30,127,216,0.9)"; g.font = "bold 40px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(letters[i] + (j + 1), w / 2, h / 2); });
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.35), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    lab.rotation.x = -Math.PI / 2; lab.position.set((i + 0.5) * C.gridCell, 0.014, (j + 0.5) * C.gridCell); layers.grid.add(lab);
  }
  const ringGeo = new THREE.RingGeometry(C.seatZoneRadius * 0.82, C.seatZoneRadius, 32);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x15b8a6, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  const inst = new THREE.InstancedMesh(ringGeo, ringMat, room.seats.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  room.seats.forEach((s, i) => { m4.compose(new THREE.Vector3(s.x, s.y + 0.002, s.z), q, new THREE.Vector3(1, 1, 1)); inst.setMatrixAt(i, m4); });
  layers.seats.add(inst);
  for (const a of room.aps) {
    const ap = new THREE.Group(); ap.position.set(a.x, a.y, a.z); layers.aps.add(ap);
    cyl(0.12, 0.12, 0.04, 28, std({ color: 0xf2f2f0, roughness: 0.35 }), 0, 0, 0, ap);
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.02, 12), new THREE.MeshBasicMaterial({ color: 0x35e0a0 })); led.rotation.x = Math.PI / 2; led.position.y = -0.021; ap.add(led);
    for (const r of [2, 4, 6]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.02, r, 64), new THREE.MeshBasicMaterial({ color: 0xf5a623, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(0, -a.y + 0.02, 0); ap.add(ring);
    }
  }
}

/* ------------------------------------------------------------------ camera rig */
const rig = { target: new THREE.Vector3(W / 2, 1.2, L / 2), yaw: 0, pitch: -0.2, dist: 8, fov: 62 };
const state = { auto: false, t: 0, speed: 1, tween: null };
function applyRig() {
  const cp = Math.cos(rig.pitch);
  camera.position.set(
    rig.target.x + rig.dist * Math.sin(rig.yaw) * cp,
    rig.target.y - rig.dist * Math.sin(rig.pitch),
    rig.target.z + rig.dist * Math.cos(rig.yaw) * cp);
  camera.lookAt(rig.target);
  camera.fov = rig.fov; camera.updateProjectionMatrix();
}
function rigFromPose(pos, target, fov) {
  const d = pos.clone().sub(target); rig.dist = Math.max(0.2, d.length());
  rig.yaw = Math.atan2(d.x, d.z); rig.pitch = -Math.asin(THREE.MathUtils.clamp(d.y / rig.dist, -0.9999, 0.9999));
  rig.target.copy(target); if (fov) rig.fov = fov;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const views = {
  front: { pos: V(W / 2, 1.65, 0.5), target: V(W / 2, 1.3, L), fov: 70, label: "From the screen" },
  back: { pos: V(W / 2 + 0.4, 1.75, L - 0.35), target: V(W / 2, 1.5, 0), fov: 70, label: "From the back" },
  seat: { pos: V(W / 2 + 1.0, 1.12, 8.6), target: V(W / 2, 1.5, 0), fov: 62, label: "From a bench" },
  corner: { pos: V(W - 0.5, 2.75, 0.5), target: V(3.0, 0.7, 8.5), fov: 66, label: "High corner" },
  plan: { pos: V(W / 2, 24, L / 2 + 0.001), target: V(W / 2, 0, L / 2), fov: 38, label: "Plan", hideCeiling: true },
  cutaway: { pos: V(W + 8.5, 11, -3.5), target: V(W / 2, 0.4, L / 2), fov: 38, label: "Cutaway", hideCeiling: true },
};
function setCeiling(v) { ceilingGroup.visible = v; const el = document.getElementById("t-ceiling"); if (el) el.checked = v; }
function goView(name, instant) {
  const v = views[name]; if (!v) return;
  state.auto = false; markFlight();
  if (v.hideCeiling) setCeiling(false); else setCeiling(true);
  const from = { target: rig.target.clone(), yaw: rig.yaw, pitch: rig.pitch, dist: rig.dist, fov: rig.fov };
  rigFromPose(v.pos, v.target, v.fov);
  const to = { target: rig.target.clone(), yaw: rig.yaw, pitch: rig.pitch, dist: rig.dist, fov: rig.fov };
  let dy = to.yaw - from.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI; to.yaw = from.yaw + dy;
  if (instant) { applyRig(); return; }
  Object.assign(rig, from); state.tween = { from, to, t: 0, dur: 1.4 };
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === name));
}

// Drone flight: two matched splines, one for the camera and one for where it looks.
const flightPos = new THREE.CatmullRomCurve3([
  V(1.1, 1.75, 0.7), V(1.2, 1.5, 3.5), V(3.5, 1.6, 6.5), V(5.15, 1.9, 8.5), V(5.15, 2.6, 11.4), V(8.7, 2.5, 11.0), V(9.3, 2.35, 7.0),
  V(8.6, 2.2, 3.0), V(6.8, 1.9, 1.4), V(4.8, 1.55, 2.3), V(1.1, 1.75, 0.7),
], true, "catmullrom", 0.5);
const flightLook = new THREE.CatmullRomCurve3([
  V(3.5, 1.2, 8.0), V(5.15, 1.0, 9.0), V(6.0, 0.9, 11.5), V(5.15, 1.2, 12.5), V(3.0, 1.0, 5.0), V(2.0, 1.4, 2.0), V(0.5, 1.4, 5.0),
  V(1.5, 1.2, 8.0), V(5.15, 1.5, 9.5), V(5.15, 1.4, 6.0), V(3.5, 1.2, 8.0),
], true, "catmullrom", 0.5);
function flightFrame(t) {
  const p = flightPos.getPointAt(t), l = flightLook.getPointAt(t);
  camera.position.copy(p); camera.lookAt(l); camera.fov = 68; camera.updateProjectionMatrix();
  rigFromPose(p, l, 68);
}
function markFlight() { const b = document.getElementById("b-fly"); if (b) b.textContent = state.auto ? "Pause flight" : "Start drone flight"; }

/* input */
const pointers = new Map(); let pinch = 0;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, b: e.button, shift: e.shiftKey }); if (state.auto) { state.auto = false; markFlight(); } state.tween = null; });
canvas.addEventListener("pointerup", (e) => pointers.delete(e.pointerId));
canvas.addEventListener("pointercancel", (e) => pointers.delete(e.pointerId));
canvas.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) rig.dist = THREE.MathUtils.clamp(rig.dist * (pinch / d), 0.3, 40); pinch = d; return;
  }
  if (p.b === 2 || p.shift) {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
    const k = rig.dist * 0.0016; rig.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
  } else {
    rig.yaw -= dx * 0.005; rig.pitch = THREE.MathUtils.clamp(rig.pitch - dy * 0.005, -1.5, 1.5);
  }
});
canvas.addEventListener("pointerup", () => { pinch = 0; });
canvas.addEventListener("wheel", (e) => { e.preventDefault(); state.tween = null; rig.dist = THREE.MathUtils.clamp(rig.dist * Math.exp(e.deltaY * 0.0012), 0.3, 40); }, { passive: false });
const keys = new Set();
addEventListener("keydown", (e) => { if (/INPUT|TEXTAREA/.test(e.target.tagName)) return; keys.add(e.key.toLowerCase()); });
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

/* post-processing: ambient occlusion for contact shadows */
let composer = null, gtao = null;
function buildComposer() {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, canvas.clientWidth, canvas.clientHeight);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.updateGtaoMaterial({ radius: 0.3, distanceExponent: 1.6, thickness: 1.0, scale: 0.8, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 20, depthPhi: 3, normalPhi: 4, radius: 8, rings: 2, samples: 16 });
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
}
let aoOn = true;
try { buildComposer(); } catch (e) { console.warn("Ambient occlusion unavailable", e); composer = null; }

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (composer) { composer.setSize(w, h); }
}
addEventListener("resize", resize);

/* ui */
const $ = (id) => document.getElementById(id);
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => goView(b.dataset.view)));
$("b-fly").addEventListener("click", () => { state.auto = !state.auto; state.tween = null; if (state.auto) setCeiling(true); markFlight(); });
$("t-ceiling").addEventListener("change", (e) => setCeiling(e.target.checked));
$("t-grid").addEventListener("change", (e) => (layers.grid.visible = e.target.checked));
$("t-seats").addEventListener("change", (e) => (layers.seats.visible = e.target.checked));
$("t-aps").addEventListener("change", (e) => (layers.aps.visible = e.target.checked));
$("t-ao").addEventListener("change", (e) => (aoOn = e.target.checked));
$("t-sun").addEventListener("input", (e) => { const v = +e.target.value; sun.intensity = v; scene.environmentIntensity = 0.3 + v * 0.08; });
$("t-lamps").addEventListener("input", (e) => { const v = +e.target.value; ceilLights.forEach((l, i) => (l.intensity = (i < 6 ? 9 : 4.5) * v)); emissiveWhite.emissiveIntensity = 0.4 + v * 1.8; });
$("t-speed").addEventListener("input", (e) => (state.speed = +e.target.value));
$("b-shot").addEventListener("click", () => {
  (composer && aoOn ? composer : renderer).render ? 0 : 0; renderFrame();
  const a = document.createElement("a"); a.download = "classroom-twin.png"; a.href = canvas.toDataURL("image/png"); a.click();
});
$("b-json").addEventListener("click", () => {
  const out = { note: "Estimated from photographs; replace with measured values.", config: room.cfg, meta: room.meta, desks: room.desks, seats: room.seats, accessPoints: room.aps, features: room.features };
  const a = document.createElement("a"); a.download = "room-model.json"; a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" })); a.click();
});
$("meta").textContent = `${room.meta.desks} desks, ${room.meta.seats} seats, ${W} m by ${L} m by ${H} m (estimated)`;

/* loop */
const clock = new THREE.Timer();
function renderFrame() { if (composer && aoOn) composer.render(); else renderer.render(scene, camera); }
function tick() {
  const dt = (clock.update(), Math.min(clock.getDelta(), 0.1));
  fans.forEach((r, i) => (r.rotation.y += dt * (3.2 + (i % 2) * 0.4)));
  if (state.tween) {
    const tw = state.tween; tw.t += dt / tw.dur; const k = Math.min(1, tw.t), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    rig.target.lerpVectors(tw.from.target, tw.to.target, e); rig.yaw = THREE.MathUtils.lerp(tw.from.yaw, tw.to.yaw, e);
    rig.pitch = THREE.MathUtils.lerp(tw.from.pitch, tw.to.pitch, e); rig.dist = THREE.MathUtils.lerp(tw.from.dist, tw.to.dist, e); rig.fov = THREE.MathUtils.lerp(tw.from.fov, tw.to.fov, e);
    if (k >= 1) state.tween = null; applyRig();
  } else if (state.auto) {
    state.t = (state.t + dt * 0.011 * state.speed) % 1; flightFrame(state.t);
    $("hud").textContent = `Altitude ${camera.position.y.toFixed(1)} m   Row about ${Math.max(1, Math.min(9, Math.round((camera.position.z - C.firstRowZ) / C.rowPitch) + 1))}`;
  } else {
    if (keys.size) {
      const fwd = new THREE.Vector3(-Math.sin(rig.yaw), 0, -Math.cos(rig.yaw)), right = new THREE.Vector3(Math.cos(rig.yaw), 0, -Math.sin(rig.yaw));
      const sp = dt * (keys.has("shift") ? 6 : 2.5);
      if (keys.has("w") || keys.has("arrowup")) rig.target.addScaledVector(fwd, sp);
      if (keys.has("s") || keys.has("arrowdown")) rig.target.addScaledVector(fwd, -sp);
      if (keys.has("d") || keys.has("arrowright")) rig.target.addScaledVector(right, sp);
      if (keys.has("a") || keys.has("arrowleft")) rig.target.addScaledVector(right, -sp);
      if (keys.has("e")) rig.target.y += sp; if (keys.has("q")) rig.target.y -= sp;
    }
    applyRig(); $("hud").textContent = "";
  }
  renderFrame();
  requestAnimationFrame(tick);
}
resize();
goView("front", true);
window.__twin = { THREE, scene, camera, renderer, rig, goView, views, setCeiling, layers, state, room, setAO: (v) => (aoOn = v), flightFrame, renderFrame, fans };
tick();
document.body.classList.add("ready");
