import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinnedModel } from "three/addons/utils/SkeletonUtils.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import kingModelUrl from "../models/king-animations.glb?url";
import "./style.css";

const worldElement = document.querySelector("#world");
const loadingElement = document.querySelector("#loading");
const loadingCopy = document.querySelector("#loading-copy");
const loadingProgress = document.querySelector("#loading-progress");
const promptElement = document.querySelector("#interaction-prompt");
const promptLabel = document.querySelector("#prompt-label");
const locationName = document.querySelector("#location-name");
const dialogBackdrop = document.querySelector("#dialog-backdrop");
const dialogTitle = document.querySelector("#dialog-title");
const dialogCopy = document.querySelector("#dialog-copy");
const dialogHint = document.querySelector("#dialog-hint");
const toastElement = document.querySelector("#toast");

const scene = new THREE.Scene();
scene.background = new THREE.Color("#9fd8f6");
scene.fog = new THREE.Fog("#9fd8f6", 240, 620);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 950);
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.16;
worldElement.appendChild(renderer.domElement);

const clock = new THREE.Clock();
const colliders = [];
const circularColliders = [];
const interactables = [];
const villagers = [];
const keys = new Set();
let buildingSerial = 0;

const KINGDOM_SIZE = 640;
const KINGDOM_EDGE = 300;
const SETTLEMENT_SPREAD = 3.8;
const CASTLE_CENTER_X = -160;
const CASTLE_CENTER_Z = -150;
const CATHEDRAL_CENTER_X = 110;
const CATHEDRAL_CENTER_Z = 125;
const OUTPOST_FLAT_CENTERS = [
  [-236, 0], [236, 0], [-228, 209],
  [228, -209], [-19, 258], [8, -258]
];
const DENSE_DISTRICT_CENTERS = [];
const cityNeighborhoods = [];
const colliderBuckets = new Map();
const COLLIDER_CELL_SIZE = 48;
let firstPerson = false;

const world = new THREE.Group();
scene.add(world);

const player = new THREE.Group();
world.add(player);
player.position.set(0, 0, 23);

let kingModel = null;
let mixer = null;
let idleAction = null;
let walkAction = null;
let sprintAction = null;
let activeAction = null;
let cameraYaw = 0;
let cameraPitch = 0.16;
let dragPointer = null;
let nearestInteractable = null;
let dialogOpen = false;
let toastTimeout = null;
let elapsed = 0;
let activeInterior = null;
let exitInteractable = null;

function makePatternTexture(base, accent, seed = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = base; ctx.fillRect(0, 0, 128, 128);
  let value = seed >>> 0;
  const random = () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 4294967296; };
  for (let i = 0; i < 420; i += 1) {
    ctx.globalAlpha = 0.035 + random() * 0.12;
    ctx.fillStyle = accent;
    const size = 1 + random() * 5;
    ctx.fillRect(random() * 128, random() * 128, size, size * (0.5 + random()));
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.anisotropy = 2;
  return texture;
}

function makeArchitectureTexture(base, accent, style = "stucco", seed = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);

  let value = seed >>> 0;
  const random = () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };

  if (style === "brick" || style === "stone") {
    const rowHeight = style === "stone" ? 42 : 26;
    const brickWidth = style === "stone" ? 76 : 54;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.4;
    for (let y = 0, row = 0; y <= 256; y += rowHeight, row += 1) {
      ctx.globalAlpha = style === "stone" ? 0.34 : 0.24;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
      const offset = row % 2 ? brickWidth / 2 : 0;
      for (let x = -brickWidth + offset; x < 256; x += brickWidth) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowHeight);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 0.1;
    for (let i = 0; i < 90; i += 1) {
      ctx.fillStyle = random() > 0.5 ? "#ffffff" : "#382d27";
      ctx.fillRect(random() * 256, random() * 256, 10 + random() * 34, 2 + random() * 5);
    }
  } else if (style === "tiles") {
    for (let row = 0; row < 11; row += 1) {
      const y = row * 24;
      const offset = row % 2 ? 16 : 0;
      for (let x = -40 + offset; x < 280; x += 32) {
        ctx.globalAlpha = 0.34;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 1, 30, 23, 5);
        ctx.fill();
        ctx.globalAlpha = 0.13;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 5, y + 4);
        ctx.quadraticCurveTo(x + 13, y + 1, x + 25, y + 5);
        ctx.stroke();
      }
    }
  } else if (style === "wood") {
    for (let x = 0; x <= 256; x += 32) {
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.strokeStyle = "#fff0cc";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 4, 0);
      ctx.bezierCurveTo(x + 12, 80, x - 5, 170, x + 3, 256);
      ctx.stroke();
    }
    for (let i = 0; i < 34; i += 1) {
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = accent;
      ctx.fillRect(random() * 256, random() * 256, 1 + random() * 2, 8 + random() * 30);
    }
  } else {
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    for (let y = 0; y < 256; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y + random() * 8);
      ctx.lineTo(256, y + random() * 8);
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 0.1;
  for (let i = 0; i < 1500; i += 1) {
    ctx.fillStyle = random() > 0.5 ? "#ffffff" : "#201b16";
    const size = 0.5 + random() * 2.4;
    ctx.fillRect(random() * 256, random() * 256, size, size);
  }
  ctx.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.4, 1.4);
  texture.anisotropy = 4;
  return texture;
}


const material = (color, roughness = 1) => new THREE.MeshStandardMaterial({ color, roughness });
const mats = {
  grass: material("#4d9b43"),
  grassLight: material("#91d45b"),
  path: material("#d7b477"),
  pathDark: material("#a97949"),
  stone: material("#778c9b"),
  stoneLight: material("#d1d9d5"),
  wood: material("#754326"),
  woodLight: material("#bd7b3d"),
  roof: material("#c84632"),
  roofBlue: material("#315fbd"),
  plaster: material("#f1d18d"),
  plasterGold: material("#f2c64d"),
  dark: material("#263c46"),
  water: new THREE.MeshStandardMaterial({ color: "#26afe5", roughness: 0.2, metalness: 0.12 }),
  leaf: material("#287d3d"),
  leafLight: material("#83d14b"),
  trunk: material("#704225"),
  iron: material("#596a73", 0.62),
  leafGold: material("#c5a83f"),
  leafDeep: material("#1d6338")
};
mats.grass.map = makePatternTexture("#4d9b43", "#c4e879", 17);
mats.path.map = makePatternTexture("#d1ad73", "#fff0bd", 29);
mats.stone.map = makePatternTexture("#778c9b", "#dce5e8", 41);
mats.wood.map = makePatternTexture("#754326", "#d18a45", 53);
mats.roof.map = makeArchitectureTexture("#c84632", "#713326", "tiles", 67);
mats.stone.map = makeArchitectureTexture("#778c9b", "#3e5969", "stone", 41);
mats.stoneLight.map = makeArchitectureTexture("#d1d9d5", "#83918e", "stone", 42);
mats.wood.map = makeArchitectureTexture("#754326", "#3d2719", "wood", 53);
mats.woodLight.map = makeArchitectureTexture("#bd7b3d", "#58371f", "wood", 54);
mats.roofBlue.map = makeArchitectureTexture("#315fbd", "#1c376c", "tiles", 68);
mats.plaster.map = makeArchitectureTexture("#f1d18d", "#aa8157", "stucco", 69);
mats.plasterGold.map = makeArchitectureTexture("#f2c64d", "#a77a20", "stucco", 70);

function addMesh(parent, geometry, mat, position, rotation) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(position.x || 0, position.y || 0, position.z || 0);
  if (rotation) mesh.rotation.set(rotation.x || 0, rotation.y || 0, rotation.z || 0);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

function mergeStaticMeshes(group) {
  const buckets = new Map();
  for (const child of [...group.children]) {
    if (!child.isMesh || child.isSkinnedMesh || child.isInstancedMesh || Array.isArray(child.material)) continue;
    child.updateMatrix();
    const materialKey = child.material.uuid;
    if (!buckets.has(materialKey)) buckets.set(materialKey, { material: child.material, meshes: [], geometries: [] });
    const bucket = buckets.get(materialKey);
    const geometry = child.geometry.clone();
    geometry.applyMatrix4(child.matrix);
    bucket.meshes.push(child);
    bucket.geometries.push(geometry);
  }

  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) {
      bucket.geometries.forEach((geometry) => geometry.dispose());
      continue;
    }

    let merged = null;
    try {
      merged = mergeGeometries(bucket.geometries, false);
    } catch (error) {
      console.warn("No se pudieron combinar algunas piezas estáticas:", error);
    }
    bucket.geometries.forEach((geometry) => geometry.dispose());
    if (!merged) continue;

    merged.computeBoundingSphere();
    const combinedMesh = new THREE.Mesh(merged, bucket.material);
    combinedMesh.castShadow = false;
    combinedMesh.receiveShadow = false;
    combinedMesh.frustumCulled = true;
    group.add(combinedMesh);

    bucket.meshes.forEach((mesh) => {
      group.remove(mesh);
      mesh.geometry.dispose();
    });
  }
}

function colliderCellKey(x, z) {
  return Math.floor(x / COLLIDER_CELL_SIZE) + ":" + Math.floor(z / COLLIDER_CELL_SIZE);
}

function indexCollider(collider) {
  const minCellX = Math.floor(collider.minX / COLLIDER_CELL_SIZE);
  const maxCellX = Math.floor(collider.maxX / COLLIDER_CELL_SIZE);
  const minCellZ = Math.floor(collider.minZ / COLLIDER_CELL_SIZE);
  const maxCellZ = Math.floor(collider.maxZ / COLLIDER_CELL_SIZE);
  for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
      const key = cellX + ":" + cellZ;
      if (!colliderBuckets.has(key)) colliderBuckets.set(key, []);
      colliderBuckets.get(key).push(collider);
    }
  }
}

function addCollider(x, z, width, depth, padding = 0.65) {
  const collider = {
    minX: x - width / 2 - padding,
    maxX: x + width / 2 + padding,
    minZ: z - depth / 2 - padding,
    maxZ: z + depth / 2 + padding
  };
  colliders.push(collider);
  indexCollider(collider);
}

function addCircularCollider(x, z, radius) {
  circularColliders.push({ x, z, radius });
}

function isInsideCircularCollider(x, z, extraRadius = 0) {
  return circularColliders.some((collider) => (
    Math.hypot(x - collider.x, z - collider.z) < collider.radius + extraRadius
  ));
}


function smoothTerrainStep(edge0, edge1, value) {
  const t = THREE.MathUtils.clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function terrainHeight(x, z) {
  const townDistance = Math.hypot(x, z);
  const castleDistance = Math.hypot(x - CASTLE_CENTER_X, z - CASTLE_CENTER_Z);
  const cathedralDistance = Math.hypot(x - CATHEDRAL_CENTER_X, z - CATHEDRAL_CENTER_Z);
  let outpostWeight = 0;
  for (const [centerX, centerZ] of OUTPOST_FLAT_CENTERS) {
    outpostWeight = Math.max(outpostWeight, 1 - smoothTerrainStep(35, 68, Math.hypot(x - centerX, z - centerZ)));
  }
  const flatWeight = Math.max(
    1 - smoothTerrainStep(45, 82, townDistance),
    1 - smoothTerrainStep(118, 178, castleDistance),
    1 - smoothTerrainStep(175, 222, cathedralDistance),
    outpostWeight
  );
  const rolling =
    Math.sin(x * 0.018 + z * 0.011) * 4.8 +
    Math.cos(z * 0.024 - x * 0.013) * 3.8 +
    Math.sin(x * 0.052) * Math.cos(z * 0.047) * 1.4;
  const distantRidge = Math.pow(Math.max(0, Math.sin(x * 0.014 + z * 0.008)), 3) * 6.5;
  const riverX = 192 + Math.sin(z * 0.014) * 18 + Math.sin(z * 0.037) * 5;
  const riverCut = Math.exp(-Math.pow((x - riverX) / 10, 2)) * 4.2;
  return (rolling + distantRidge) * (1 - flatWeight) - riverCut * (1 - flatWeight);
}

function addGround() {
  const size = KINGDOM_SIZE;
  const segments = 320;
  const half = size / 2;
  const positions = [];
  const colors = [];
  const indices = [];
  const color = new THREE.Color();

  for (let iz = 0; iz <= segments; iz += 1) {
    const z = -half + (iz / segments) * size;
    for (let ix = 0; ix <= segments; ix += 1) {
      const x = -half + (ix / segments) * size;
      const height = terrainHeight(x, z);
      positions.push(x, height - 0.12, z);

      const variation = Math.sin(x * 0.0031 + z * 0.0017) * 0.045 +
        Math.cos(z * 0.0026 - x * 0.0019) * 0.035;
      if (height > 8.5) color.setRGB(0.39 + variation, 0.43 + variation, 0.39 + variation);
      else if (height > 4.8) color.setRGB(0.43 + variation, 0.49 + variation, 0.34 + variation);
      else color.setRGB(0.30 + variation, 0.55 + variation, 0.24 + variation);

      const dryland = smoothTerrainStep(0.2, 0.95, Math.sin(z * 0.0008 + x * 0.0003)) * (z > 950 ? 0.16 : 0);
      color.lerp(new THREE.Color("#b69b59"), dryland);
      colors.push(color.r, color.g, color.b);
    }
  }

  for (let iz = 0; iz < segments; iz += 1) {
    for (let ix = 0; ix < segments; ix += 1) {
      const a = iz * (segments + 1) + ix;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 })
  );
  terrainMesh.frustumCulled = true;
  world.add(terrainMesh);

  const patch = addMesh(world, new THREE.CircleGeometry(25, 40), mats.grassLight, { x: 0, y: -0.045, z: 5 }, { x: -Math.PI / 2 });
  patch.scale.set(1.2, 0.82, 1);
}

function addEasternRiverAndBridge() {
  const positions = [];
  const indices = [];
  const steps = 160;
  const halfWidth = 7.2;
  for (let i = 0; i <= steps; i += 1) {
    const z = -KINGDOM_EDGE + (i / steps) * KINGDOM_EDGE * 2;
    const centerX = 192 + Math.sin(z * 0.014) * 18 + Math.sin(z * 0.037) * 5;
    const waterY = terrainHeight(centerX, z) + 1.05;
    positions.push(centerX - halfWidth, waterY, z, centerX + halfWidth, waterY, z);
    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const riverGeometry = new THREE.BufferGeometry();
  riverGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  riverGeometry.setIndex(indices);
  riverGeometry.computeVertexNormals();
  world.add(new THREE.Mesh(riverGeometry, new THREE.MeshStandardMaterial({
    color: "#239ed0", roughness: 0.22, metalness: 0.1,
    transparent: true, opacity: 0.92, side: THREE.DoubleSide
  })));
  const bridgeX = 192;
  const bridgeY = terrainHeight(bridgeX, 0) + 1.2;
  addMesh(world, new THREE.BoxGeometry(28, 1.15, 13), mats.stoneLight, { x: bridgeX, y: bridgeY, z: 0 });
  for (const side of [-1, 1]) {
    addMesh(world, new THREE.BoxGeometry(28, 1.4, 0.5), mats.stone, { x: bridgeX, y: bridgeY + 1, z: side * 6.1 });
  }
}

function addOuterWildlands() {
  let seed = 69217;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const forestSpots = [];
  let attempts = 0;
  while (forestSpots.length < 72 && attempts < 900) {
    attempts += 1;
    const angle = random() * Math.PI * 2;
    const radius = 118 + random() * 155;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const riverX = 192 + Math.sin(z * 0.014) * 18 + Math.sin(z * 0.037) * 5;
    const nearRiver = Math.abs(x - riverX) < 15;
    const nearMonument =
      Math.hypot(x - CASTLE_CENTER_X, z - CASTLE_CENTER_Z) < 145 ||
      Math.hypot(x - CATHEDRAL_CENTER_X, z - CATHEDRAL_CENTER_Z) < 195;
    if (nearRiver || nearMonument || Math.hypot(x, z) < 100) continue;
    forestSpots.push({ x, z, scale: 0.9 + random() * 0.8, variant: Math.floor(random() * 4) });
  }
  const forestTrunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.23, 0.4, 2.8, 6), mats.trunk, forestSpots.length
  );
  const forestCanopies = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1.5, 1),
    new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.96, flatShading: true }),
    forestSpots.length
  );
  const treeColors = ["#287d3d", "#83d14b", "#1d6338", "#c5a83f"];
  const treeDummy = new THREE.Object3D();
  forestSpots.forEach((spot, i) => {
    const groundY = terrainHeight(spot.x, spot.z);
    treeDummy.position.set(spot.x, groundY + 1.4 * spot.scale, spot.z);
    treeDummy.scale.setScalar(spot.scale);
    treeDummy.rotation.set(0, spot.variant * 0.57, 0);
    treeDummy.updateMatrix();
    forestTrunks.setMatrixAt(i, treeDummy.matrix);
    treeDummy.position.set(spot.x, groundY + 3.25 * spot.scale, spot.z);
    treeDummy.scale.set(1.45 * spot.scale, 1.65 * spot.scale, 1.45 * spot.scale);
    treeDummy.rotation.set(spot.variant * 0.2, spot.variant * 0.63, spot.variant * 0.1);
    treeDummy.updateMatrix();
    forestCanopies.setMatrixAt(i, treeDummy.matrix);
    forestCanopies.setColorAt(i, new THREE.Color(treeColors[spot.variant]));
  });
  forestTrunks.instanceMatrix.needsUpdate = true;
  forestCanopies.instanceMatrix.needsUpdate = true;
  if (forestCanopies.instanceColor) forestCanopies.instanceColor.needsUpdate = true;
  world.add(forestTrunks, forestCanopies);

  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0), material("#737d79", 0.98), 36
  );
  const dummy = new THREE.Object3D();
  let index = 0;
  let rockAttempts = 0;
  while (index < 36 && rockAttempts < 900) {
    rockAttempts += 1;
    const x = (random() - 0.5) * 550;
    const z = (random() - 0.5) * 550;
    const height = terrainHeight(x, z);
    if (height < 2.8 || Math.hypot(x, z) < 100) continue;
    dummy.position.set(x, height + 0.5, z);
    const scale = 1.2 + random() * 2.5;
    dummy.scale.set(scale * 1.4, scale, scale);
    dummy.rotation.set(random(), random() * Math.PI, random());
    dummy.updateMatrix();
    rocks.setMatrixAt(index++, dummy.matrix);
  }
  rocks.count = index;
  rocks.instanceMatrix.needsUpdate = true;
  world.add(rocks);

  const outposts = [
    ["Posada del Camino", -62, 0, "#cba77b", "#75483d"],
    ["Cabaña del Cazador", 62, 0, "#b79a72", "#526346"],
    ["Aldea del Río", -60, 55, "#d8bd8b", "#527a9d"],
    ["Atalaya del Este", 60, -55, "#a9b2a8", "#46596a"],
    ["Aldea del Ocaso", -5, 68, "#d5ad7b", "#9a4d37"],
    ["Ermita del Bosque", 2, -68, "#c9c4a5", "#566e50"]
  ];
  for (const [name, x, z, wallColor, roofColor] of outposts) {
    addHouse(name, x, z, wallColor, roofColor, 8, 7, 5.2);
  }
}

function makePathTile(x, z, width, depth, colorIndex = 0) {
  const tile = addMesh(
    world,
    new THREE.BoxGeometry(width, 0.12, depth),
    colorIndex % 3 === 0 ? mats.path : colorIndex % 3 === 1 ? mats.pathDark : mats.stoneLight,
    { x, y: -0.005, z }
  );
  tile.castShadow = false;
  return tile;
}

function addRoad(x1, z1, x2, z2, width = 3.8) {
  const length = Math.hypot(x2 - x1, z2 - z1);
  const angle = Math.atan2(x2 - x1, z2 - z1);
  const count = Math.ceil(length / 2.2);
  for (let i = 0; i <= count; i += 1) {
    const t = count === 0 ? 0 : i / count;
    const cx = THREE.MathUtils.lerp(x1, x2, t);
    const cz = THREE.MathUtils.lerp(z1, z2, t);
    const tile = makePathTile(cx, cz, width * (0.8 + Math.random() * 0.18), 2 + Math.random() * 0.35, i);
    tile.rotation.y = angle;
  }
}

function addRoadStrip(x1, z1, x2, z2, width = 3.8, spread = true) {
  const coordinateScale = spread ? SETTLEMENT_SPREAD : 1;
  x1 *= coordinateScale;
  z1 *= coordinateScale;
  x2 *= coordinateScale;
  z2 *= coordinateScale;

  const length = Math.hypot(x2 - x1, z2 - z1);
  if (length < 0.01) return;
  const directionX = (x2 - x1) / length;
  const directionZ = (z2 - z1) / length;
  const perpendicularX = directionZ;
  const perpendicularZ = -directionX;
  const segments = Math.max(1, Math.ceil(length / 12));
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const centerX = THREE.MathUtils.lerp(x1, x2, t);
    const centerZ = THREE.MathUtils.lerp(z1, z2, t);
    const leftX = centerX + perpendicularX * width / 2;
    const leftZ = centerZ + perpendicularZ * width / 2;
    const rightX = centerX - perpendicularX * width / 2;
    const rightZ = centerZ - perpendicularZ * width / 2;
    positions.push(
      leftX, terrainHeight(leftX, leftZ) + 0.12, leftZ,
      rightX, terrainHeight(rightX, rightZ) + 0.12, rightZ
    );
    uvs.push(0, t * length / 12, 1, t * length / 12);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const road = new THREE.Mesh(geometry, mats.path);
  road.frustumCulled = true;
  world.add(road);
}

function addTree(x, z, scale = 1, variant = 0) {
  const group = new THREE.Group();
  const treeX = x * SETTLEMENT_SPREAD;
  const treeZ = z * SETTLEMENT_SPREAD;
  group.position.set(treeX, terrainHeight(treeX, treeZ), treeZ);
  group.scale.setScalar(scale);
  world.add(group);
  const trunkHeight = variant % 3 === 2 ? 2.2 : 1.8;
  addMesh(group, new THREE.CylinderGeometry(0.2, 0.34, trunkHeight, 6), mats.trunk, { x: 0, y: trunkHeight / 2, z: 0 });
  const leafMat = [mats.leaf, mats.leafLight, mats.leafDeep, mats.leafGold][variant % 4];
  if (variant % 3 === 1) {
    addMesh(group, new THREE.IcosahedronGeometry(1.35, 1), leafMat, { x: 0, y: 2.75, z: 0 });
    addMesh(group, new THREE.IcosahedronGeometry(1.0, 1), leafMat, { x: -0.72, y: 2.45, z: 0.12 });
    addMesh(group, new THREE.IcosahedronGeometry(1.0, 1), leafMat, { x: 0.72, y: 2.45, z: -0.12 });
  } else if (variant % 3 === 2) {
    for (let layer = 0; layer < 3; layer += 1) {
      const crown = addMesh(group, new THREE.ConeGeometry(1.55 - layer * 0.3, 2.0, 7), leafMat, { x: 0, y: 2.4 + layer * 0.85, z: 0 });
      crown.rotation.y = variant * 0.27;
    }
  } else {
    const crown = addMesh(group, new THREE.ConeGeometry(1.45, 2.8, 7), leafMat, { x: 0, y: 2.65, z: 0 });
    crown.rotation.y = variant * 0.31;
    addMesh(group, new THREE.ConeGeometry(1.05, 2.0, 7), mats.leafLight, { x: 0.12, y: 3.45, z: 0.04 });
  }
  mergeStaticMeshes(group);
  return group;
}

function addLantern(x, z) {
  const group = new THREE.Group();
  const lanternX = x * SETTLEMENT_SPREAD;
  const lanternZ = z * SETTLEMENT_SPREAD;
  group.position.set(lanternX, terrainHeight(lanternX, lanternZ), lanternZ);
  world.add(group);
  addMesh(group, new THREE.CylinderGeometry(0.09, 0.13, 2.5, 6), mats.wood, { x: 0, y: 1.25, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.48, 0.52, 0.48), mats.iron, { x: 0, y: 2.6, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.28, 0.32, 0.28), new THREE.MeshStandardMaterial({ color: "#ffe4a1", emissive: "#d99a37", emissiveIntensity: 0.65 }), { x: 0, y: 2.6, z: 0 });
  addMesh(group, new THREE.ConeGeometry(0.38, 0.3, 4), mats.wood, { x: 0, y: 3.02, z: 0 });
  mergeStaticMeshes(group);
}

function createBuildingSign(label) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  context.fillStyle = "#463528";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#d4b77d";
  context.lineWidth = 9;
  context.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
  context.fillStyle = "#f3dfb2";
  context.font = "bold 42px Georgia";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label.toUpperCase(), canvas.width / 2, canvas.height / 2, 460);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.92 });
}

const houseMaterialCache = new Map();
function getHouseMaterial(color, type) {
  const key = type + ":" + color;
  if (houseMaterialCache.has(key)) return houseMaterialCache.get(key);
  let seed = 0;
  for (let i = 0; i < key.length; i += 1) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
  const texture = makeArchitectureTexture(
    color,
    type === "roof" ? "#533027" : "#6a5140",
    type === "roof" ? "tiles" : "brick",
    seed
  );
  const mat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.96 });
  houseMaterialCache.set(key, mat);
  return mat;
}
function addHouse(name, x, z, color, roofColor, width = 7, depth = 6, height = 4.1) {
  const houseX = x * SETTLEMENT_SPREAD;
  const houseZ = z * SETTLEMENT_SPREAD;
  const group = new THREE.Group();
  group.position.set(houseX, terrainHeight(houseX, houseZ), houseZ);
  world.add(group);

  const wallMaterial = getHouseMaterial(color, "wall");
  const roofMaterial = getHouseMaterial(roofColor, "roof");
  const frontZ = depth / 2;

  // Cimientos, fachada y techo.
  addMesh(group, new THREE.BoxGeometry(width + 0.45, 0.42, depth + 0.45), mats.stone, { x: 0, y: 0.21, z: 0 });
  addMesh(group, new THREE.BoxGeometry(width, height, depth), wallMaterial, { x: 0, y: height / 2 + 0.25, z: 0 });
  addMesh(group, new THREE.ConeGeometry(width * 0.76, 2.8, 4), roofMaterial, { x: 0, y: height + 1.65, z: 0 }, { y: Math.PI / 4 });

  // Puerta, ventanas y marcos de madera.
  addMesh(group, new THREE.BoxGeometry(1.25, 2.25, 0.18), mats.wood, { x: 0, y: 1.35, z: frontZ + 0.11 });
  addMesh(group, new THREE.SphereGeometry(0.075, 8, 6), mats.plasterGold, { x: 0.42, y: 1.25, z: frontZ + 0.22 });
  for (const side of [-1, 1]) {
    const windowX = side * width * 0.29;
    addMesh(group, new THREE.BoxGeometry(1.02, 1.08, 0.16), mats.dark, { x: windowX, y: 2.75, z: frontZ + 0.12 });
    addMesh(group, new THREE.BoxGeometry(1.18, 0.12, 0.22), mats.woodLight, { x: windowX, y: 2.75, z: frontZ + 0.2 });
    addMesh(group, new THREE.BoxGeometry(0.12, 1.2, 0.22), mats.woodLight, { x: windowX, y: 2.75, z: frontZ + 0.2 });
    addMesh(group, new THREE.BoxGeometry(0.12, 1.2, 0.22), mats.woodLight, { x: windowX, y: 2.75, z: frontZ + 0.2 });
  }
  addMesh(group, new THREE.BoxGeometry(Math.min(width * 0.52, 4.2), 0.16, 0.28), mats.wood, { x: 0, y: 2.92, z: frontZ + 0.23 });
  addMesh(group, new THREE.PlaneGeometry(Math.min(width * 0.5, 4.0), 0.86), createBuildingSign(name), { x: 0, y: 2.93, z: frontZ + 0.39 });

  // Chimenea y detalles laterales.
  addMesh(group, new THREE.BoxGeometry(0.72, 1.75, 0.8), mats.stone, { x: width * 0.29, y: height + 1.65, z: -depth * 0.23 });
  addMesh(group, new THREE.BoxGeometry(0.9, 0.18, 0.95), mats.stoneLight, { x: width * 0.29, y: height + 2.55, z: -depth * 0.23 });
  addMesh(group, new THREE.BoxGeometry(0.18, height, 0.18), mats.woodLight, { x: -width / 2 + 0.18, y: height / 2 + 0.25, z: frontZ + 0.08 });
  addMesh(group, new THREE.BoxGeometry(0.18, height, 0.18), mats.woodLight, { x: width / 2 - 0.18, y: height / 2 + 0.25, z: frontZ + 0.08 });

  if (name === "Herrería") {
    addMesh(group, new THREE.BoxGeometry(1.2, 0.75, 0.9), mats.iron, { x: -width / 2 - 0.8, y: 0.78, z: 0.4 });
    addMesh(group, new THREE.CylinderGeometry(0.12, 0.12, 1.5, 6), mats.iron, { x: -width / 2 - 0.9, y: 2.4, z: -1.3 });
    addMesh(group, new THREE.BoxGeometry(2.2, 0.18, 1.2), mats.wood, { x: 0, y: 2.7, z: frontZ + 1.15 });
  }
  if (name === "Herbalista" || name === "Hospital") {
    addMesh(group, new THREE.BoxGeometry(1.3, 1.2, 0.55), mats.wood, { x: width / 2 + 0.65, y: 0.85, z: 0.3 });
    for (let i = 0; i < 3; i += 1) {
      addMesh(group, new THREE.CylinderGeometry(0.12, 0.15, 0.48, 7), i === 1 ? mats.leafLight : mats.woodLight, { x: width / 2 + 0.65 + (i - 1) * 0.35, y: 1.7, z: 0.25 });
    }
  }
  if (["Gremio de aventureros", "Cuarteles", "Templo", "Residencia noble"].includes(name)) {
    for (const side of [-1, 1]) {
      addMesh(group, new THREE.CylinderGeometry(0.17, 0.22, 2.8, 8), mats.stoneLight, { x: side * width * 0.34, y: 1.7, z: frontZ + 0.42 });
    }
    addMesh(group, new THREE.BoxGeometry(width * 0.65, 0.22, 1.0), mats.wood, { x: 0, y: 2.95, z: frontZ + 0.48 });
  }
  if (name === "Establos" || name === "Granja") {
    addMesh(group, new THREE.BoxGeometry(1.1, 1.0, 0.12), mats.wood, { x: -width * 0.3, y: 0.95, z: frontZ + 0.2 });
    addMesh(group, new THREE.BoxGeometry(1.1, 1.0, 0.12), mats.wood, { x: width * 0.3, y: 0.95, z: frontZ + 0.2 });
  }

  mergeStaticMeshes(group);

  const buildingId = "house-" + (++buildingSerial);
  const entryPosition = { x: houseX, z: houseZ + depth / 2 + 3.1, rotation: Math.PI };
  addCollider(houseX, houseZ, width + 1.1, depth + 1.1, 0.8);
  interactables.push({
    id: buildingId,
    interiorKey: buildingId,
    action: "enter",
    name,
    x: entryPosition.x,
    z: entryPosition.z,
    entryPosition,
    radius: 4.3,
    description: getBuildingDescription(name),
    hint: "Presioná E para entrar. Al salir volverás a esta puerta."
  });
  return group;
}

function getBuildingDescription(name) {
  const descriptions = {
    "Taberna": "La taberna reúne viajeros, mercaderes y aventureros. Más adelante podrás escuchar rumores, conocer héroes y reclutar nuevos compañeros.",
    "Herrería": "El herrero trabaja desde temprano. Aquí vas a poder comprar, fabricar y mejorar las armas y armaduras de tus aventureros.",
    "Herbalista": "La herbalista conoce las plantas del reino y sus propiedades. Podrás comprar remedios, investigar enfermedades y negociar antídotos.",
    "Mercado": "Los comerciantes ofrecen alimentos, materiales y mercancías. Desde aquí podrás desarrollar el comercio del reino.",
    "Casa del pueblo": "Las viviendas forman el corazón del reino. Sus habitantes tendrán trabajos, necesidades, historias y problemas que podrán llegar hasta tu trono.",
    "Gremio de aventureros": "El gremio es el punto de encuentro de héroes y mercenarios. Aquí podrás conocer aventureros, formar equipos y encargar expediciones.",
    "Cuarteles": "Los soldados entrenan aquí. Podrás reclutar guardias, organizar patrullas y preparar la defensa de las murallas.",
    "Templo": "El templo reúne a la comunidad y a sus figuras religiosas. Podrás celebrar ceremonias, pedir consejo y tratar asuntos de fe.",
    "Establos": "Los cuidadores alojan caballos y animales de carga. Aquí podrás preparar monturas, transporte y caravanas.",
    "Granja": "La granja produce alimentos y materias primas. Su producción ayudará a abastecer a la población.",
    "Carpintería": "Los carpinteros fabrican muebles, herramientas y materiales para ampliar los edificios del reino.",
    "Residencia noble": "Una familia noble vive aquí. Sus alianzas, disputas y casamientos pueden influir en la política del reino.",
    "Almacén real": "Aquí se guardan los recursos del reino. Más adelante podrás organizar reservas de alimentos, materiales y equipamiento.",
    "Hospital": "Los sanadores atienden a los enfermos y heridos. Podrás financiar tratamientos y organizar la respuesta ante epidemias."
  };
  return descriptions[name] || "Este lugar formará parte de la vida cotidiana del reino.";
}

function addCastle() {
  const castle = new THREE.Group();
  castle.position.set(CASTLE_CENTER_X, terrainHeight(CASTLE_CENTER_X, CASTLE_CENTER_Z), CASTLE_CENTER_Z);
  world.add(castle);

  const gold = material("#f2c34e", 0.55);
  const royalBlue = material("#2858aa");
  const bannerRed = material("#bd3038");
  const darkWindow = material("#263b55");
  const warmWindow = new THREE.MeshStandardMaterial({ color: "#ffd978", emissive: "#db9b2c", emissiveIntensity: 0.28 });
  const paleStone = material("#d8e0dc");
  const deepStone = material("#6f8291");

  // Gran plataforma y cuerpo principal del castillo.
  addMesh(castle, new THREE.BoxGeometry(30, 0.9, 26), mats.stone, { x: 0, y: 0.35, z: 0 });
  addMesh(castle, new THREE.BoxGeometry(24, 10.5, 19), paleStone, { x: 0, y: 5.6, z: 0 });
  addMesh(castle, new THREE.BoxGeometry(25, 0.7, 20), deepStone, { x: 0, y: 1.0, z: 0 });

  // Keep central elevado, con tejado azul real y remates dorados.
  addMesh(castle, new THREE.BoxGeometry(15.5, 7.2, 12.5), mats.stoneLight, { x: 0, y: 13.6, z: -2.5 });
  addMesh(castle, new THREE.ConeGeometry(10.0, 6.2, 4), royalBlue, { x: 0, y: 20.3, z: -2.5 }, { y: Math.PI / 4 });
  addMesh(castle, new THREE.SphereGeometry(0.68, 10, 8), gold, { x: 0, y: 23.5, z: -2.5 });

  // Cuatro grandes torres con almenas y techos cónicos.
  for (const side of [-1, 1]) {
    for (const front of [-1, 1]) {
      const tx = side * 12.1;
      const tz = front * 9.7;
      addMesh(castle, new THREE.CylinderGeometry(2.05, 2.35, 15.5, 10), deepStone, { x: tx, y: 7.75, z: tz });
      addMesh(castle, new THREE.CylinderGeometry(2.2, 2.2, 0.65, 10), paleStone, { x: tx, y: 15.35, z: tz });
      for (let i = 0; i < 8; i += 1) {
        const angle = (Math.PI * 2 * i) / 8;
        addMesh(castle, new THREE.BoxGeometry(0.72, 0.9, 0.72), paleStone, {
          x: tx + Math.cos(angle) * 2.0, y: 15.95, z: tz + Math.sin(angle) * 2.0
        });
      }
      addMesh(castle, new THREE.ConeGeometry(2.7, 5.3, 8), front > 0 ? mats.roof : royalBlue, { x: tx, y: 18.9, z: tz });
      addMesh(castle, new THREE.SphereGeometry(0.22, 8, 6), gold, { x: tx, y: 21.55, z: tz });
    }
  }

  // Alas laterales y contrafuertes para que el conjunto tenga más volumen.
  for (const side of [-1, 1]) {
    addMesh(castle, new THREE.BoxGeometry(5.5, 7.2, 13), mats.stoneLight, { x: side * 9.3, y: 4.0, z: -1.0 });
    for (const z of [-5.5, 3.5]) {
      addMesh(castle, new THREE.BoxGeometry(0.9, 8.8, 1.1), paleStone, { x: side * 11.2, y: 4.5, z });
    }
  }

  // Puerta monumental, marco de piedra, ventanas y detalles de fachada.
  addMesh(castle, new THREE.BoxGeometry(3.5, 5.0, 0.24), darkWindow, { x: 0, y: 2.75, z: 9.62 });
  addMesh(castle, new THREE.BoxGeometry(3.0, 4.45, 0.22), mats.wood, { x: 0, y: 2.35, z: 9.82 });
  addMesh(castle, new THREE.BoxGeometry(3.9, 0.35, 0.42), gold, { x: 0, y: 5.35, z: 9.72 });
  for (const side of [-1, 1]) {
    addMesh(castle, new THREE.BoxGeometry(0.38, 5.3, 0.42), gold, { x: side * 1.92, y: 2.7, z: 9.72 });
    addMesh(castle, new THREE.BoxGeometry(1.15, 1.9, 0.22), darkWindow, { x: side * 7.3, y: 6.1, z: 9.62 });
    addMesh(castle, new THREE.BoxGeometry(1.3, 0.16, 0.28), gold, { x: side * 7.3, y: 7.12, z: 9.78 });
    addMesh(castle, new THREE.BoxGeometry(0.13, 1.95, 0.28), gold, { x: side * 7.3, y: 6.1, z: 9.78 });
    addMesh(castle, new THREE.BoxGeometry(0.95, 1.55, 0.22), warmWindow, { x: side * 4.0, y: 12.6, z: 3.82 });
  }
  for (const x of [-8, -4, 4, 8]) {
    addMesh(castle, new THREE.BoxGeometry(1.05, 1.65, 0.2), darkWindow, { x, y: 5.8, z: 9.62 });
    addMesh(castle, new THREE.BoxGeometry(1.18, 0.14, 0.25), gold, { x, y: 6.68, z: 9.78 });
  }

  // Almenas en el techo del cuerpo principal.
  for (let x = -10.5; x <= 10.5; x += 1.5) {
    addMesh(castle, new THREE.BoxGeometry(0.82, 0.9, 0.82), paleStone, { x, y: 11.15, z: 0 });
  }
  for (let z = -7.5; z <= 7.5; z += 1.5) {
    for (const side of [-1, 1]) {
      addMesh(castle, new THREE.BoxGeometry(0.82, 0.9, 0.82), paleStone, { x: side * 11.2, y: 11.15, z });
    }
  }

  // Estandartes rojos y azules: silueta visible desde la plaza.
  for (const side of [-1, 1]) {
    const x = side * 10.3;
    addMesh(castle, new THREE.CylinderGeometry(0.09, 0.09, 4.4, 6), gold, { x, y: 13.8, z: 10.0 });
    addMesh(castle, new THREE.BoxGeometry(0.16, 2.5, 1.55), side < 0 ? bannerRed : royalBlue, { x: x + side * 0.82, y: 14.15, z: 10.0 });
    addMesh(castle, new THREE.ConeGeometry(0.22, 0.5, 3), gold, { x, y: 16.15, z: 10.0 }, { z: Math.PI });
  }

  // Escalinata frontal.
  for (let step = 0; step < 4; step += 1) {
    addMesh(castle, new THREE.BoxGeometry(5.2, 0.28, 0.95), step % 2 ? paleStone : mats.stoneLight, {
      x: 0, y: 0.22 + step * 0.2, z: 10.0 + step * 0.82
    });
  }

  mergeStaticMeshes(castle);
  castle.scale.setScalar(7.0);
  addCollider(CASTLE_CENTER_X, CASTLE_CENTER_Z, 230, 205, 4.0);
  interactables.push({
    id: "castle",
    interiorKey: "castle",
    action: "enter",
    name: "Castillo real",
    x: CASTLE_CENTER_X,
    z: -34,
    entryPosition: { x: CASTLE_CENTER_X, z: -34, rotation: Math.PI },
    radius: 13,
    description: "La fortaleza monumental de Albor. Sus torres dominan la ciudad y su gran salón alberga el trono, el consejo y las audiencias del reino.",
    hint: "Presioná E para entrar al castillo. Al salir volverás a su puerta."
  });

  const courtyard = addMesh(world, new THREE.BoxGeometry(155, 0.14, 50), mats.pathDark, { x: CASTLE_CENTER_X, y: -0.035, z: CASTLE_CENTER_Z + 127.5 });
  courtyard.castShadow = false;
}
function addWallsAndGate() {
  const wallMaterial = mats.stone;
  const wallHeight = 4.8;
  const wallY = wallHeight / 2;
  const edge = KINGDOM_EDGE;
  const span = edge * 2;
  const wallThickness = 1.8;
  const gateHalfWidth = 10;
  function wall(x, z, width, depth) {
    addMesh(world, new THREE.BoxGeometry(width, wallHeight, depth), wallMaterial, { x, y: wallY, z });
    const horizontal = width >= depth;
    const count = Math.floor(Math.max(width, depth) / 5.5);
    const geometry = horizontal
      ? new THREE.BoxGeometry(1.15, 0.8, 2.0)
      : new THREE.BoxGeometry(2.0, 0.8, 1.15);
    const crenels = new THREE.InstancedMesh(geometry, mats.stoneLight, count + 1);
    const dummy = new THREE.Object3D();
    for (let i = 0; i <= count; i += 1) {
      const t = count === 0 ? 0 : i / count;
      dummy.position.set(
        horizontal ? x - width / 2 + width * t : x,
        wallHeight + 0.25,
        horizontal ? z : z - depth / 2 + depth * t
      );
      dummy.updateMatrix();
      crenels.setMatrixAt(i, dummy.matrix);
    }
    crenels.instanceMatrix.needsUpdate = true;
    world.add(crenels);
  }
  wall(0, -edge, span, wallThickness);
  wall(-edge, 0, wallThickness, span);
  wall(edge, 0, wallThickness, span);
  wall(-(edge + gateHalfWidth) / 2, edge, edge - gateHalfWidth, wallThickness);
  wall((edge + gateHalfWidth) / 2, edge, edge - gateHalfWidth, wallThickness);
  for (const x of [-8, 8]) {
    addMesh(world, new THREE.BoxGeometry(5.5, 16, 5.5), mats.stone, { x, y: 8, z: edge });
    addMesh(world, new THREE.ConeGeometry(4.0, 5.5, 4), mats.roof, { x, y: 18.5, z: edge }, { y: Math.PI / 4 });
  }
  const gateTop = addMesh(world, new THREE.BoxGeometry(18, 3.0, 5.5), mats.stone, { x: 0, y: 15, z: edge });
  gateTop.castShadow = true;
  const boundaryColliders = [
    { minX: -301, maxX: -299, minZ: -301, maxZ: 301 },
    { minX: 299, maxX: 301, minZ: -301, maxZ: 301 },
    { minX: -301, maxX: 301, minZ: -301, maxZ: -299 },
    { minX: -301, maxX: -10.8, minZ: 299, maxZ: 301 },
    { minX: 10.8, maxX: 301, minZ: 299, maxZ: 301 }
  ];
  for (const collider of boundaryColliders) {
    colliders.push(collider);
    indexCollider(collider);
  }
}

function makeBarkTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 512;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 256, 0);
  gradient.addColorStop(0, "#402719");
  gradient.addColorStop(0.28, "#895536");
  gradient.addColorStop(0.52, "#b17b4d");
  gradient.addColorStop(0.78, "#704329");
  gradient.addColorStop(1, "#3b2418");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 512);
  let seed = 48371;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 180; i += 1) {
    const x = random() * 256;
    ctx.strokeStyle = random() > 0.5 ? "#e5b37a" : "#28180f";
    ctx.globalAlpha = 0.06 + random() * 0.15;
    ctx.lineWidth = 1 + random() * 6;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (random() - 0.5) * 20, 160, x + (random() - 0.5) * 16, 350, x + (random() - 0.5) * 10, 512);
    ctx.stroke();
  }
  for (let i = 0; i < 12; i += 1) {
    ctx.globalAlpha = 0.13;
    ctx.strokeStyle = "#24170f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(20 + random() * 216, random() * 512, 4 + random() * 5, 10 + random() * 12, random(), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.6, 1.5);
  texture.anisotropy = 2;
  return texture;
}

function makeLeafTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(30, 8, 95, 120);
  gradient.addColorStop(0, "#b9ef76");
  gradient.addColorStop(0.45, "#65bd45");
  gradient.addColorStop(1, "#28733a");
  ctx.beginPath();
  ctx.moveTo(64, 5);
  ctx.bezierCurveTo(104, 34, 94, 87, 64, 123);
  ctx.bezierCurveTo(34, 87, 24, 34, 64, 5);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = "rgba(231,255,184,.78)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 13);
  ctx.quadraticCurveTo(66, 65, 64, 116);
  ctx.stroke();
  ctx.strokeStyle = "rgba(28,91,39,.55)";
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 5; i += 1) {
    const y = 29 + i * 15;
    const reach = 10 + i * 1.5;
    ctx.beginPath();
    ctx.moveTo(64, y);
    ctx.lineTo(64 - reach * 1.5, y - 10);
    ctx.moveTo(64, y);
    ctx.lineTo(64 + reach * 1.5, y - 10);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}


function createTreeInscriptionMaterial() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  const stone = ctx.createLinearGradient(0, 0, 1024, 512);
  stone.addColorStop(0, "#17291f");
  stone.addColorStop(0.5, "#294232");
  stone.addColorStop(1, "#101d18");
  ctx.fillStyle = stone;
  ctx.fillRect(0, 0, 1024, 512);

  // Faint engraved stone grain.
  let seed = 74129;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 900; i += 1) {
    ctx.globalAlpha = 0.035 + random() * 0.075;
    ctx.fillStyle = random() > 0.5 ? "#d8c38c" : "#050d09";
    const width = 1 + random() * 8;
    ctx.fillRect(random() * 1024, random() * 512, width, 1 + random() * 3);
  }
  ctx.globalAlpha = 1;

  // Double gold border and leaf-like corner ornaments.
  ctx.strokeStyle = "#d8b76d";
  ctx.lineWidth = 9;
  ctx.strokeRect(22, 22, 980, 468);
  ctx.strokeStyle = "#795d32";
  ctx.lineWidth = 3;
  ctx.strokeRect(39, 39, 946, 434);

  for (const x of [74, 950]) {
    for (const y of [78, 434]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = "#e2c37b";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.quadraticCurveTo(-38, -5, 0, -33);
      ctx.quadraticCurveTo(39, -3, 0, 32);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 28);
      ctx.lineTo(0, -27);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f3d995";
  ctx.shadowColor = "rgba(240,190,91,.45)";
  ctx.shadowBlur = 18;
  ctx.font = "bold 51px Georgia";
  ctx.fillText("EL ÁRBOL DE LOS PRIMEROS DÍAS", 512, 112);
  ctx.shadowBlur = 0;

  ctx.strokeStyle = "rgba(226,190,112,.75)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(170, 158);
  ctx.lineTo(854, 158);
  ctx.stroke();

  ctx.fillStyle = "#f0ead6";
  ctx.font = "30px Georgia";
  const lines = [
    "Antes de los reyes y de los caminos,",
    "sus raíces ya abrazaban esta tierra.",
    "De sus ramas nació el refugio;",
    "de su sombra, la paz de Albor.",
    "Mientras una sola hoja resista al invierno,",
    "el reino nunca estará solo."
  ];
  lines.forEach((line, index) => ctx.fillText(line, 512, 210 + index * 42));

  ctx.fillStyle = "#e9c878";
  ctx.font = "bold 24px Georgia";
  ctx.fillText("QUIEN PROTEGE LA RAÍZ, PROTEGE EL REINO.", 512, 467);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: texture,
    color: "#ffffff",
    roughness: 0.9,
    metalness: 0.08,
    emissive: "#30210b",
    emissiveIntensity: 0.12
  });
}

function addTreeAltar() {
  const altar = new THREE.Group();
  altar.position.set(0, 0, 18.35);
  world.add(altar);

  const darkStone = material("#4e5b5d", 0.92);
  const paleStone = material("#aeb9ac", 0.94);
  const goldStone = material("#c8a65a", 0.68);

  // Escalinata baja y bloque ceremonial.
  addMesh(altar, new THREE.BoxGeometry(5.0, 0.34, 2.9), darkStone, { x: 0, y: 0.17, z: 0 });
  addMesh(altar, new THREE.BoxGeometry(4.35, 0.3, 2.45), paleStone, { x: 0, y: 0.48, z: 0 });
  addMesh(altar, new THREE.BoxGeometry(3.9, 0.38, 1.85), darkStone, { x: 0, y: 0.82, z: -0.12 });

  // Monumental inscription slab facing the approach from the south.
  addMesh(altar, new THREE.BoxGeometry(3.85, 2.55, 0.42), darkStone, { x: 0, y: 2.25, z: -0.42 });
  addMesh(altar, new THREE.BoxGeometry(3.55, 2.28, 0.1), goldStone, { x: 0, y: 2.25, z: -0.155 });
  const inscription = addMesh(
    altar,
    new THREE.PlaneGeometry(3.38, 2.08),
    createTreeInscriptionMaterial(),
    { x: 0, y: 2.25, z: -0.095 }
  );

  // Crown-like stone leaves above the tablet.
  addMesh(altar, new THREE.ConeGeometry(0.48, 1.0, 5), mats.leafGold, { x: 0, y: 4.0, z: -0.42 });
  for (const side of [-1, 1]) {
    addMesh(altar, new THREE.CylinderGeometry(0.12, 0.16, 2.0, 7), paleStone, { x: side * 1.8, y: 1.45, z: -0.42 });
    addMesh(altar, new THREE.SphereGeometry(0.22, 8, 6), goldStone, { x: side * 1.8, y: 2.55, z: -0.42 });
  }

  addCollider(0, 18.35, 4.5, 2.2, 0.35);
  interactables.push({
    name: "Altar del Árbol Ancestral",
    x: 0,
    z: 21.2,
    radius: 4.8,
    description: "La inscripción está dedicada al Árbol de los Primeros Días: «Antes de los reyes y de los caminos, sus raíces ya abrazaban esta tierra. De sus ramas nació el refugio; de su sombra, la paz de Albor. Mientras una sola hoja resista al invierno, el reino nunca estará solo. Quien protege la raíz, protege el reino».\n\nLos antiguos reyes juraban proteger este árbol antes de sentarse en el trono.",
    hint: "Presioná E para leer la inscripción del altar."
  });
}


function addGrandCathedral() {
  const cathedral = new THREE.Group();
  cathedral.position.set(CATHEDRAL_CENTER_X, terrainHeight(CATHEDRAL_CENTER_X, CATHEDRAL_CENTER_Z), CATHEDRAL_CENTER_Z);
  world.add(cathedral);

  const paleStone = material("#d7ded8", 0.92);
  const shadowStone = material("#87969a", 0.96);
  const ivory = material("#f0e5c9", 0.86);
  const deepRoof = material("#245b70", 0.78);
  const gold = material("#d6b45e", 0.62);
  const glass = new THREE.MeshStandardMaterial({
    color: "#55bde8", emissive: "#176a9a", emissiveIntensity: 0.6,
    metalness: 0.14, roughness: 0.25
  });
  const roseGlass = new THREE.MeshStandardMaterial({
    color: "#ce78a5", emissive: "#8a285c", emissiveIntensity: 0.48,
    metalness: 0.08, roughness: 0.28
  });

  addMesh(cathedral, new THREE.BoxGeometry(126, 2, 132), shadowStone, { x: 0, y: 1, z: 0 });
  addMesh(cathedral, new THREE.BoxGeometry(116, 1.1, 124), paleStone, { x: 0, y: 2.55, z: 0 });
  addMesh(cathedral, new THREE.BoxGeometry(54, 36, 108), ivory, { x: 0, y: 21, z: 0 });
  addMesh(cathedral, new THREE.BoxGeometry(22, 27, 94), paleStone, { x: -37, y: 16.5, z: 0 });
  addMesh(cathedral, new THREE.BoxGeometry(22, 27, 94), paleStone, { x: 37, y: 16.5, z: 0 });
  addMesh(cathedral, new THREE.BoxGeometry(100, 30, 28), paleStone, { x: 0, y: 18, z: 4 });

  for (const side of [-1, 1]) {
    const roof = addMesh(cathedral, new THREE.BoxGeometry(36, 2.8, 114), deepRoof, {
      x: side * 15.7, y: 42.5, z: 0
    });
    roof.rotation.z = side * -0.52;
    addMesh(cathedral, new THREE.BoxGeometry(15, 2.2, 100), deepRoof, {
      x: side * 38, y: 31.5, z: 0
    });
  }

  for (const side of [-1, 1]) {
    for (let z = -42; z <= 42; z += 14) {
      addMesh(cathedral, new THREE.BoxGeometry(4.5, 31, 5.5), shadowStone, { x: side * 29, y: 16.5, z });
      addMesh(cathedral, new THREE.ConeGeometry(3.0, 8, 4), paleStone, { x: side * 29, y: 34.5, z }, { y: Math.PI / 4 });
      addMesh(cathedral, new THREE.BoxGeometry(1.9, 12.5, 0.28), glass, { x: side * 27.55, y: 21, z: z + 5.1 });
      addMesh(cathedral, new THREE.ConeGeometry(1.0, 2.6, 4), glass, { x: side * 27.55, y: 28.4, z: z + 5.1 });
    }
  }

  addMesh(cathedral, new THREE.BoxGeometry(18, 22, 1.2), shadowStone, { x: 0, y: 13, z: -54.5 });
  addMesh(cathedral, new THREE.BoxGeometry(12, 18, 0.75), mats.wood, { x: 0, y: 11, z: -53.7 });
  for (const side of [-1, 1]) {
    addMesh(cathedral, new THREE.CylinderGeometry(1.15, 1.35, 22, 10), ivory, { x: side * 8, y: 13, z: -55 });
    addMesh(cathedral, new THREE.SphereGeometry(0.8, 10, 8), gold, { x: side * 8, y: 24.5, z: -55 });
  }

  addMesh(cathedral, new THREE.CircleGeometry(8.4, 40), roseGlass, { x: 0, y: 39, z: -54.3 }, { y: Math.PI });
  addMesh(cathedral, new THREE.TorusGeometry(9.1, 0.65, 8, 40), gold, { x: 0, y: 39, z: -53.9 });
  for (const x of [-21, -14, 14, 21]) {
    addMesh(cathedral, new THREE.BoxGeometry(3.1, 12.5, 0.35), glass, { x, y: 17, z: -54.2 });
    addMesh(cathedral, new THREE.ConeGeometry(1.55, 4.5, 4), glass, { x, y: 25.3, z: -54.2 });
  }

  for (const side of [-1, 1]) {
    const x = side * 42;
    addMesh(cathedral, new THREE.BoxGeometry(17, 48, 18), shadowStone, { x, y: 25, z: -43 });
    addMesh(cathedral, new THREE.BoxGeometry(19, 2, 20), ivory, { x, y: 49.5, z: -43 });
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI * 2 * i) / 8;
      addMesh(cathedral, new THREE.BoxGeometry(1.8, 3.2, 1.8), ivory, {
        x: x + Math.cos(angle) * 8.5, y: 52, z: -43 + Math.sin(angle) * 8.5
      });
    }
    addMesh(cathedral, new THREE.ConeGeometry(12, 29, 8), deepRoof, { x, y: 67, z: -43 });
    addMesh(cathedral, new THREE.SphereGeometry(1.0, 10, 8), gold, { x, y: 82, z: -43 });
    addMesh(cathedral, new THREE.CylinderGeometry(0.12, 0.12, 7, 6), gold, { x, y: 87, z: -43 });
    addMesh(cathedral, new THREE.BoxGeometry(4.2, 0.18, 0.18), gold, { x, y: 87, z: -43 });
  }

  addMesh(cathedral, new THREE.BoxGeometry(25, 30, 25), paleStone, { x: 0, y: 48, z: 10 });
  addMesh(cathedral, new THREE.ConeGeometry(18, 38, 8), deepRoof, { x: 0, y: 82, z: 10 });
  addMesh(cathedral, new THREE.SphereGeometry(1.3, 10, 8), gold, { x: 0, y: 102, z: 10 });
  addMesh(cathedral, new THREE.CylinderGeometry(0.16, 0.16, 12, 6), gold, { x: 0, y: 108, z: 10 });
  addMesh(cathedral, new THREE.BoxGeometry(5.5, 0.22, 0.22), gold, { x: 0, y: 108, z: 10 });
  addMesh(cathedral, new THREE.BoxGeometry(0.22, 0.22, 5.5), gold, { x: 0, y: 108, z: 10 });

  for (let step = 0; step < 7; step += 1) {
    addMesh(cathedral, new THREE.BoxGeometry(48 + step * 5, 0.75, 2.2), ivory, {
      x: 0, y: 1.9 - step * 0.1, z: -59 - step * 2.25
    });
  }
  addMesh(cathedral, new THREE.BoxGeometry(88, 0.24, 34), mats.pathDark, { x: 0, y: 0.15, z: -76 });

  mergeStaticMeshes(cathedral);
  cathedral.scale.setScalar(2.35);
  addCollider(CATHEDRAL_CENTER_X, CATHEDRAL_CENTER_Z, 296, 310, 6.0);
  interactables.push({
    id: "grand-cathedral",
    interiorKey: "grand-cathedral",
    action: "enter",
    name: "Gran Catedral de Albor",
    x: CATHEDRAL_CENTER_X,
    z: -57,
    entryPosition: { x: CATHEDRAL_CENTER_X, z: -57, rotation: 0 },
    radius: 14,
    description: "La Gran Catedral domina el horizonte del reino. Sus torres gemelas, vitrales y nave monumental son el corazón espiritual de Albor.",
    hint: "Presioná E para entrar. Al salir volverás a la escalinata de la catedral."
  });
}

function addCeremonialBoulevard() {
  addRoadStrip(CASTLE_CENTER_X, -34, -28, -28, 5.5, false);
  addRoadStrip(CATHEDRAL_CENTER_X, -57, 28, -28, 5.5, false);
  addRoadStrip(-28, -28, 28, -28, 4.2, false);
}

function addGiantTree() {
  const tree = new THREE.Group();
  tree.position.set(0, 0, 4);
  world.add(tree);

  // Gran pedestal circular de piedra: reemplaza por completo la fuente.
  addMesh(tree, new THREE.CylinderGeometry(10.35, 10.75, 0.52, 48), mats.stone, { x: 0, y: 0.26, z: 0 });
  addMesh(tree, new THREE.TorusGeometry(10.2, 0.2, 7, 56), mats.stoneLight, { x: 0, y: 0.54, z: 0 }, { x: Math.PI / 2 });
  addMesh(tree, new THREE.CylinderGeometry(7.0, 7.5, 0.12, 40), mats.pathDark, { x: 0, y: 0.57, z: 0 });

  const barkTexture = makeBarkTexture();
  const bark = new THREE.MeshStandardMaterial({
    map: barkTexture, bumpMap: barkTexture, bumpScale: 0.11,
    color: "#f0d0a2", roughness: 0.96
  });

  // Tronco alto y macizo, con taper natural.
  const trunk = addMesh(tree, new THREE.CylinderGeometry(1.18, 2.65, 17, 14, 8), bark, { x: 0.2, y: 8.55, z: 0 });
  trunk.rotation.z = -0.025;
  trunk.rotation.x = 0.018;

  const up = new THREE.Vector3(0, 1, 0);
  const dummy = new THREE.Object3D();
  function addLimbInstances(items, topRadius, bottomRadius) {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(topRadius, bottomRadius, 1, 9, 2), bark, items.length);
    items.forEach((item, index) => {
      const direction = item.to.clone().sub(item.from);
      dummy.position.copy(item.from).add(item.to).multiplyScalar(0.5);
      dummy.quaternion.setFromUnitVectors(up, direction.clone().normalize());
      dummy.scale.set(item.radius, direction.length(), item.radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = true;
    tree.add(mesh);
  }

  // Raíces extendidas y ramas principales, ambas instanciadas.
  const roots = [];
  for (let i = 0; i < 9; i += 1) {
    const angle = (Math.PI * 2 * i) / 9 + 0.12;
    const length = 5.1 + (i % 3) * 0.58;
    roots.push({
      from: new THREE.Vector3(0.12, 1.45, 0),
      to: new THREE.Vector3(Math.cos(angle) * length, 0.19, Math.sin(angle) * length),
      radius: 1.05 + (i % 2) * 0.13
    });
  }
  addLimbInstances(roots, 0.08, 0.92);

  const branches = [
    [[0,5.4,0],[-7.0,12.4,1.4],0.76], [[0.1,6.8,0],[6.9,12.8,-1.8],0.73],
    [[0.2,9,0],[-5.2,16.7,-4.1],0.61], [[0.2,9.8,0],[5.0,17.2,4.4],0.59],
    [[0.35,11.2,0],[-8.3,18,-1],0.48], [[0.45,11.8,0],[8.1,18.5,0.5],0.48],
    [[0.4,12.5,0],[-2.4,20,5.7],0.4], [[0.5,13.1,0],[2.7,20.7,-5.4],0.4]
  ].map(([a,b,radius]) => ({
    from: new THREE.Vector3(...a),
    to: new THREE.Vector3(...b),
    radius
  }));
  addLimbInstances(branches, 0.08, 0.62);

  const palette = ["#1d6e35","#267d38","#329342","#43a747","#65bd4b","#85cb55","#9bd765"];
  let seed = 91723;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const randomColor = () => new THREE.Color(palette[Math.floor(random() * palette.length)]);

  // Volumen de copa: una malla instanciada con 104 masas de hojas.
  const canopy = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.96, flatShading: true }),
    104
  );
  for (let i = 0; i < 104; i += 1) {
    const vertical = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const radial = Math.cbrt(random()) * 0.98;
    const horizontal = Math.sqrt(1 - vertical * vertical) * radial;
    dummy.position.set(Math.cos(angle) * horizontal * 11.4, 21.8 + vertical * radial * 9.1, Math.sin(angle) * horizontal * 9.25);
    const size = 1.45 + random() * 1.1;
    dummy.scale.set(size * (0.9 + random() * 0.28), size * 0.82, size * (0.88 + random() * 0.26));
    dummy.rotation.set(random() * Math.PI, random() * Math.PI * 2, random() * Math.PI);
    dummy.updateMatrix();
    canopy.setMatrixAt(i, dummy.matrix);
    canopy.setColorAt(i, randomColor());
  }
  canopy.instanceMatrix.needsUpdate = true;
  if (canopy.instanceColor) canopy.instanceColor.needsUpdate = true;
  tree.add(canopy);

  // 1.850 hojas reales texturizadas en una sola llamada de dibujo.
  const leafMaterial = new THREE.MeshStandardMaterial({
    map: makeLeafTexture(), alphaTest: 0.38, side: THREE.DoubleSide,
    roughness: 0.96, metalness: 0
  });
  const leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMaterial, 1850);
  const normal = new THREE.Vector3();
  const forward = new THREE.Vector3(0, 0, 1);
  const roll = new THREE.Quaternion();
  for (let i = 0; i < 1850; i += 1) {
    const vertical = random() * 1.86 - 0.93;
    const angle = random() * Math.PI * 2;
    const radial = 0.83 + random() * 0.19;
    const horizontal = Math.sqrt(1 - vertical * vertical) * radial;
    const dx = Math.cos(angle) * horizontal;
    const dz = Math.sin(angle) * horizontal;
    dummy.position.set(dx * 11.55, 21.8 + vertical * 9.15 * radial, dz * 9.45);
    normal.set(dx / 11.55, vertical / 9.15, dz / 9.45).normalize();
    dummy.quaternion.setFromUnitVectors(forward, normal);
    roll.setFromAxisAngle(normal, random() * Math.PI * 2);
    dummy.quaternion.multiply(roll);
    dummy.scale.set(0.34 + random() * 0.22, 0.68 + random() * 0.48, 1);
    dummy.updateMatrix();
    leaves.setMatrixAt(i, dummy.matrix);
    leaves.setColorAt(i, randomColor());
  }
  leaves.instanceMatrix.needsUpdate = true;
  if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  tree.add(leaves);

  // Brotes decorativos alrededor de la base.
  const undergrowth = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.42, 0),
    new THREE.MeshStandardMaterial({ color: "#6dbb48", roughness: 1 }),
    18
  );
  for (let i = 0; i < 18; i += 1) {
    const angle = (Math.PI * 2 * i) / 18;
    const radius = 7.0 + (i % 2) * 0.45;
    dummy.position.set(Math.cos(angle) * radius, 0.62, Math.sin(angle) * radius);
    dummy.scale.set(0.85 + (i % 3) * 0.12, 0.7 + (i % 2) * 0.1, 0.8 + (i % 4) * 0.08);
    dummy.rotation.set(0, angle, 0);
    dummy.updateMatrix();
    undergrowth.setMatrixAt(i, dummy.matrix);
  }
  undergrowth.instanceMatrix.needsUpdate = true;
  tree.add(undergrowth);

  // El límite circular cubre todo el cantero elevado, no solo el tronco.
  addCircularCollider(0, 4, 11.55);
  addTreeAltar();
}

const npcModelAssets = Object.entries(import.meta.glob("../models/*.glb", {
  eager: true,
  query: "?url",
  import: "default"
}))
  .filter(([path]) => !path.toLowerCase().endsWith("/king-animations.glb"))
  .map(([path, url]) => ({ path, url }))
  .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));

const npcGltfLoader = new GLTFLoader();
const npcGltfCache = new Map();
let npcModelDeck = [];

function shuffleNpcAssets(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function nextNpcModelAsset() {
  if (!npcModelDeck.length) npcModelDeck = shuffleNpcAssets(npcModelAssets);
  return npcModelDeck.pop();
}

async function loadNpcModel(villager, asset) {
  try {
    if (!npcGltfCache.has(asset.url)) {
      npcGltfCache.set(asset.url, npcGltfLoader.loadAsync(asset.url));
    }
    const gltf = await npcGltfCache.get(asset.url);
    const character = cloneSkinnedModel(gltf.scene);

    const bounds = new THREE.Box3().setFromObject(character);
    const size = new THREE.Vector3();
    bounds.getSize(size);
    const scale = 1.72 / Math.max(size.y, 0.01);
    character.scale.setScalar(scale);
    character.position.y = -bounds.min.y * scale;
    character.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = false;
        child.frustumCulled = true;
      }
    });
    villager.group.add(character);
    villager.fallbackVisual.visible = false;
    villager.modelPath = asset.path;

    const normalizeAnimationName = (name) => name.toLowerCase().replaceAll(" ", "").replaceAll("_", "").replaceAll("-", "");
    const findClip = (target) => gltf.animations.find((clip) => normalizeAnimationName(clip.name) === target);
    const walkRelaxClip = findClip("walkrelax") || findClip("walk") || findClip("walkgolem");
    const idleClip = findClip("idle") || gltf.animations[0];
    const mixer = new THREE.AnimationMixer(character);
    const walkAction = walkRelaxClip ? mixer.clipAction(walkRelaxClip) : null;

    if (walkAction) {
      walkAction.timeScale = 1.0;
      walkAction.play();
    } else if (idleClip) {
      mixer.clipAction(idleClip).play();
    }

    villager.animationMixer = mixer;
  } catch (error) {
    console.error("No se pudo cargar el modelo del aldeano:", asset.path, error);
  }
}

function loadRandomVillagerModels() {
  if (!npcModelAssets.length) {
    console.warn("No hay GLB de aldeanos dentro de models/.");
    return;
  }

  // Una baraja sin repetición: cada aldeano conserva una variante distinta.
  // Cuatro cargas en paralelo evitan un pico grande de CPU, memoria y decodificación.
  const assignment = shuffleNpcAssets(villagers);
  const jobs = assignment.map((villager) => ({ villager, asset: nextNpcModelAsset() }))
    .filter((job) => job.asset);
  let cursor = 0;
  const workerCount = Math.min(4, jobs.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      await loadNpcModel(job.villager, job.asset);
    }
  });
  void Promise.all(workers);
}

function addVillager(x, z, color, name, message) {
  const villagerX = x * SETTLEMENT_SPREAD;
  const villagerZ = z * SETTLEMENT_SPREAD;
  const group = new THREE.Group();
  group.position.set(villagerX, 0, villagerZ);
  world.add(group);

  const fallbackVisual = new THREE.Group();
  group.add(fallbackVisual);
  const robeMat = material(color);
  const skinMat = material("#edbd91");
  const hairPalette = ["#3b2b24", "#6b4328", "#242b32", "#b77736"];
  const hairMat = material(hairPalette[villagers.length % hairPalette.length]);
  addMesh(fallbackVisual, new THREE.CylinderGeometry(0.34, 0.48, 1.0, 7), robeMat, { x: 0, y: 0.95, z: 0 });
  addMesh(fallbackVisual, new THREE.BoxGeometry(0.66, 0.14, 0.5), mats.wood, { x: 0, y: 0.72, z: 0 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.31, 10, 8), skinMat, { x: 0, y: 1.67, z: 0 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.25, 8, 6), hairMat, { x: 0, y: 1.84, z: -0.08 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.045, 6, 5), mats.dark, { x: -0.11, y: 1.7, z: 0.27 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.045, 6, 5), mats.dark, { x: 0.11, y: 1.7, z: 0.27 });
  const hatVariant = villagers.length % 3;
  if (hatVariant === 0) {
    addMesh(fallbackVisual, new THREE.CylinderGeometry(0.38, 0.38, 0.12, 8), mats.wood, { x: 0, y: 2.0, z: 0 });
    addMesh(fallbackVisual, new THREE.ConeGeometry(0.34, 0.55, 6), mats.plasterGold, { x: 0, y: 2.28, z: 0 });
  } else if (hatVariant === 1) {
    addMesh(fallbackVisual, new THREE.CylinderGeometry(0.42, 0.42, 0.1, 8), hairMat, { x: 0, y: 2.0, z: 0 });
  } else {
    addMesh(fallbackVisual, new THREE.SphereGeometry(0.34, 8, 6), robeMat, { x: 0, y: 1.92, z: -0.03 });
  }
  addMesh(fallbackVisual, new THREE.BoxGeometry(0.12, 0.65, 0.16), robeMat, { x: -0.42, y: 1.03, z: 0 });
  addMesh(fallbackVisual, new THREE.BoxGeometry(0.12, 0.65, 0.16), robeMat, { x: 0.42, y: 1.03, z: 0 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.14, 7, 6), skinMat, { x: -0.42, y: 0.72, z: 0.02 });
  addMesh(fallbackVisual, new THREE.SphereGeometry(0.14, 7, 6), skinMat, { x: 0.42, y: 0.72, z: 0.02 });

  group.position.y = terrainHeight(villagerX, villagerZ);
  villagers.push({
    group,
    fallbackVisual,
    home: new THREE.Vector3(villagerX, terrainHeight(villagerX, villagerZ), villagerZ),
    phase: Math.random() * Math.PI * 2,
    radius: 16 + Math.random() * 17,
    animationMixer: null,
    modelPath: null
  });

  interactables.push({
    name,
    x: villagerX,
    z: villagerZ + 1.2,
    radius: 2.5,
    description: message,
    hint: "Hablá con el habitante."
  });
}


const interiorRooms = new Map();
function createInteriorRoom(name, index, roomKey) {
  const origin = new THREE.Vector3(2000 + index * 30, 0, 0);
  const room = new THREE.Group();
  room.position.copy(origin);
  world.add(room);
  const floorMat = new THREE.MeshStandardMaterial({ color: "#8d7558", map: makePatternTexture("#8d7558", "#d9b98a", 80 + index), roughness: 1 });
  const wallMat = new THREE.MeshStandardMaterial({ color: "#d7c7a5", map: makePatternTexture("#d7c7a5", "#fff0cb", 90 + index), roughness: 1 });
  addMesh(room, new THREE.BoxGeometry(18, 0.35, 16), floorMat, { x: 0, y: -0.18, z: 0 });
  addMesh(room, new THREE.BoxGeometry(18, 5.5, 0.6), wallMat, { x: 0, y: 2.55, z: -8 });
  addMesh(room, new THREE.BoxGeometry(0.6, 5.5, 16), wallMat, { x: -9, y: 2.55, z: 0 });
  addMesh(room, new THREE.BoxGeometry(0.6, 5.5, 16), wallMat, { x: 9, y: 2.55, z: 0 });
  addMesh(room, new THREE.BoxGeometry(6.2, 5.5, 0.6), wallMat, { x: -5.9, y: 2.55, z: 8 });
  addMesh(room, new THREE.BoxGeometry(6.2, 5.5, 0.6), wallMat, { x: 5.9, y: 2.55, z: 8 });
  for (const x of [-7, -3.5, 0, 3.5, 7]) addMesh(room, new THREE.BoxGeometry(0.22, 0.25, 15), mats.wood, { x, y: 5.1, z: 0 });
  const lamp = new THREE.MeshStandardMaterial({ color: "#ffd88a", emissive: "#e6a84e", emissiveIntensity: 0.45 });
  for (const x of [-6.5, 6.5]) {
    addMesh(room, new THREE.BoxGeometry(0.35, 0.5, 0.25), mats.iron, { x, y: 3.1, z: -7.55 });
    addMesh(room, new THREE.SphereGeometry(0.22, 8, 6), lamp, { x, y: 3.35, z: -7.35 });
  }
  if (name === "Herrería") {
    addMesh(room, new THREE.BoxGeometry(4.5, 1.1, 2), mats.wood, { x: -3, y: 0.55, z: -2 });
    addMesh(room, new THREE.BoxGeometry(1.3, 1.1, 1.3), mats.iron, { x: 3.5, y: 0.55, z: -3 });
    addMesh(room, new THREE.CylinderGeometry(0.65, 0.8, 0.8, 8), mats.iron, { x: 3.5, y: 1.5, z: -3 });
  } else if (name === "Gremio de aventureros") {
    addMesh(room, new THREE.BoxGeometry(6.5, 1.2, 2), mats.wood, { x: 0, y: 0.6, z: -3.2 });
    addMesh(room, new THREE.BoxGeometry(3.8, 2.3, 0.18), mats.woodLight, { x: 0, y: 2.1, z: -7.55 });
  } else if (name === "Taberna") {
    for (const x of [-5, 0, 5]) {
      addMesh(room, new THREE.CylinderGeometry(1, 1, 0.25, 8), mats.wood, { x, y: 1.15, z: -1 });
      addMesh(room, new THREE.CylinderGeometry(0.12, 0.12, 1.1, 6), mats.wood, { x, y: 0.58, z: -1 });
    }
    addMesh(room, new THREE.BoxGeometry(7, 1.5, 1.2), mats.wood, { x: 0, y: 0.75, z: -6 });
  } else {
    addMesh(room, new THREE.BoxGeometry(5.8, 1.15, 2), mats.wood, { x: 0, y: 0.58, z: -2 });
    addMesh(room, new THREE.BoxGeometry(2.2, 1, 1.2), mats.plasterGold, { x: 0, y: 1.55, z: -2 });
  }
  room.visible = false;
  interiorRooms.set(roomKey, { room, origin, name });
  return interiorRooms.get(roomKey);
}
function enterInterior(building) {
  if (!building || activeInterior) return;
  const roomKey = building.interiorKey || building.id;
  let interior = interiorRooms.get(roomKey);
  if (!interior) interior = createInteriorRoom(building.name, interiorRooms.size, roomKey);
  if (!interior) return;

  const entryPosition = building.entryPosition || { x: building.x, z: building.z, rotation: Math.PI };
  activeInterior = { ...interior, roomKey, exitPosition: { ...entryPosition } };
  interior.room.visible = true;
  player.position.set(interior.origin.x, 0, 4.5);
  player.rotation.y = Math.PI;
  exitInteractable = {
    id: "exit-" + roomKey,
    action: "exit",
    name: "Salir al reino",
    x: interior.origin.x,
    z: 6.2,
    radius: 3.5,
    description: "La puerta te devuelve al exterior.",
    hint: "Presioná E para salir por la misma puerta por la que entraste."
  };
  interactables.push(exitInteractable);
  locationName.textContent = "Interior: " + building.name;
}
function leaveInterior() {
  if (!activeInterior) return;
  activeInterior.room.visible = false;
  const index = interactables.indexOf(exitInteractable);
  if (index >= 0) interactables.splice(index, 1);
  const exitPosition = activeInterior.exitPosition;
  player.position.set(exitPosition.x, terrainHeight(exitPosition.x, exitPosition.z), exitPosition.z);
  player.rotation.y = exitPosition.rotation ?? Math.PI;
  exitInteractable = null;
  activeInterior = null;
  locationName.textContent = "Exterior del reino";
}


function createCityInstance(parent, geometry, mat, count) {
  if (count <= 0) return null;
  const mesh = new THREE.InstancedMesh(geometry, mat, count);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.frustumCulled = true;
  parent.add(mesh);
  return mesh;
}

function setCityInstance(mesh, index, x, y, z, sx, sy, sz, yaw = 0, color = null) {
  if (!mesh) return;
  const dummy = setCityInstance.dummy || (setCityInstance.dummy = new THREE.Object3D());
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, yaw, 0);
  dummy.scale.set(sx, sy, sz);
  dummy.updateMatrix();
  mesh.setMatrixAt(index, dummy.matrix);
  if (color) mesh.setColorAt(index, new THREE.Color(color));
}

function addDenseNeighborhoods() {
  const wallTexture = makeArchitectureTexture("#ead7bd", "#8b6248", "brick", 5001);
  const roofTexture = makeArchitectureTexture("#c87850", "#69392f", "tiles", 5002);
  const woodTexture = makeArchitectureTexture("#a8764d", "#472b20", "wood", 5003);
  const stoneTexture = makeArchitectureTexture("#c6c9c3", "#6e7778", "stone", 5004);
  const wallMaterial = new THREE.MeshStandardMaterial({ map: wallTexture, roughness: 0.94 });
  const roofMaterial = new THREE.MeshStandardMaterial({ map: roofTexture, roughness: 0.92 });
  const woodMaterial = new THREE.MeshStandardMaterial({ map: woodTexture, roughness: 0.9 });
  const stoneMaterial = new THREE.MeshStandardMaterial({ map: stoneTexture, roughness: 0.97 });
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: "#243c4a", roughness: 0.22, metalness: 0.12,
    emissive: "#122a3a", emissiveIntensity: 0.12
  });
  const alleyMaterial = new THREE.MeshStandardMaterial({
    color: "#a58c6b", map: makePatternTexture("#a58c6b", "#e1c99c", 5010), roughness: 1
  });

  const wallPalette = ["#ead2ad", "#ca9a86", "#bac5ad", "#e4cba2", "#c3b6ac", "#d6a36f", "#aabac0", "#d7b9a6", "#b9a5c2", "#d4d1b7"];
  const roofPalette = ["#a94c3c", "#75483f", "#53677a", "#8b5a42", "#6b6e67", "#a66b42", "#b45a48", "#485b70"];
  const awningPalette = ["#b73e37", "#d8a843", "#477c9d", "#718b55"];

  const GRID_COUNT = 72;
  const CHUNK_SIZE = 18;
  const GRID_START = -283.5;
  const STEP = 8.0;
  const HOUSE_WIDTH = 6.25;
  const HOUSE_DEPTH = 6.3;
  const STORY_HEIGHT = 2.82;
  const protectedColliders = [...colliders];
  let seed = 917331;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const chunks = new Map();
  let houseCount = 0;
  let twoStoryCount = 0;
  let threeStoryCount = 0;

  // A continuous 72 x 72 grid fills almost the whole compact kingdom.
  // Each facade is about 6.3 m wide, leaving narrow pedestrian passages.
  for (let row = 0; row < GRID_COUNT; row += 1) {
    for (let col = 0; col < GRID_COUNT; col += 1) {
      const worldX = GRID_START + col * STEP;
      const worldZ = GRID_START + row * STEP;
      const riverX = 192 + Math.sin(worldZ * 0.014) * 18 + Math.sin(worldZ * 0.037) * 5;
      if (Math.abs(worldX - riverX) < 12.5) continue;

      const yaw = row % 2 === 0 ? 0 : Math.PI;
      const width = HOUSE_WIDTH + random() * 0.45;
      const depth = HOUSE_DEPTH + random() * 0.4;
      const intersectsExisting = protectedColliders.some((box) => (
        worldX + width / 2 + 0.24 > box.minX &&
        worldX - width / 2 - 0.24 < box.maxX &&
        worldZ + depth / 2 + 0.24 > box.minZ &&
        worldZ - depth / 2 - 0.24 < box.maxZ
      ));
      if (intersectsExisting || isInsideCircularCollider(worldX, worldZ, 15.5)) continue;
      if (Math.abs(worldX) > KINGDOM_EDGE - 8 || Math.abs(worldZ) > KINGDOM_EDGE - 8) continue;

      const stories = random() < 0.43 ? 3 : 2;
      const totalHeight = stories * STORY_HEIGHT;
      const pitched = random() < 0.13;
      const balcony = random() < 0.74;
      const waterTank = random() < 0.52;
      const roofShed = !waterTank && random() < 0.3;
      const shop = random() < 0.16;
      const wallColor = wallPalette[Math.floor(random() * wallPalette.length)];
      const roofColor = roofPalette[Math.floor(random() * roofPalette.length)];
      const awningColor = awningPalette[Math.floor(random() * awningPalette.length)];
      const entryDistance = depth / 2 + 0.82;
      const frontX = Math.sin(yaw);
      const frontZ = Math.cos(yaw);
      const entryX = worldX + frontX * entryDistance;
      const entryZ = worldZ + frontZ * entryDistance;

      addCollider(worldX, worldZ, width, depth, 0.12);
      const id = "dense-home-" + (++buildingSerial);
      interactables.push({
        id,
        interiorKey: id,
        action: "enter",
        name: shop ? "Casa y comercio del barrio" : "Casa del barrio",
        x: entryX,
        z: entryZ,
        radius: 2.9,
        entryPosition: { x: entryX, z: entryZ, rotation: yaw },
        description: getBuildingDescription("Casa del pueblo"),
        hint: "Presioná E para entrar. Al salir volverás a este pasillo estrecho."
      });

      const chunkCol = Math.floor(col / CHUNK_SIZE);
      const chunkRow = Math.floor(row / CHUNK_SIZE);
      const key = chunkCol + ":" + chunkRow;
      if (!chunks.has(key)) chunks.set(key, { chunkCol, chunkRow, houses: [] });
      chunks.get(key).houses.push({
        col, row, worldX, worldZ, width, depth, stories, totalHeight,
        yaw, pitched, balcony, waterTank, roofShed, shop, wallColor, roofColor, awningColor
      });
      houseCount += 1;
      if (stories === 3) threeStoryCount += 1;
      else twoStoryCount += 1;
    }
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  const roofCone = new THREE.ConeGeometry(0.72, 1, 4);
  const tankGeometry = new THREE.CylinderGeometry(0.65, 0.78, 1.5, 8);

  for (const chunk of chunks.values()) {
    const minCol = chunk.chunkCol * CHUNK_SIZE;
    const maxCol = Math.min(GRID_COUNT - 1, minCol + CHUNK_SIZE - 1);
    const minRow = chunk.chunkRow * CHUNK_SIZE;
    const maxRow = Math.min(GRID_COUNT - 1, minRow + CHUNK_SIZE - 1);
    const centerCol = (minCol + maxCol) / 2;
    const centerRow = (minRow + maxRow) / 2;
    const centerX = GRID_START + centerCol * STEP;
    const centerZ = GRID_START + centerRow * STEP;
    const baseY = terrainHeight(centerX, centerZ);
    const district = new THREE.Group();
    district.position.set(centerX, baseY, centerZ);

    const houses = chunk.houses.map((house) => ({
      ...house,
      x: house.worldX - centerX,
      z: house.worldZ - centerZ,
      y: terrainHeight(house.worldX, house.worldZ) - baseY
    }));
    const flatHouses = houses.filter((house) => !house.pitched);
    const pitchedHouses = houses.filter((house) => house.pitched);
    const windowCount = houses.reduce((total, house) => total + house.stories * 2, 0);
    const bandCount = houses.reduce((total, house) => total + house.stories - 1, 0);
    const balconyCount = houses.reduce((total, house) => total + (house.balcony ? house.stories - 1 : 0), 0);
    const tanks = houses.filter((house) => house.waterTank);
    const sheds = houses.filter((house) => house.roofShed);
    const awnings = houses.filter((house) => house.shop);
    const chunkColumns = maxCol - minCol + 1;
    const chunkRows = maxRow - minRow + 1;
    const alleyCount = chunkColumns + chunkRows + 2;

    const cityWall = createCityInstance(district, box, wallMaterial, houses.length);
    const cityFoundation = createCityInstance(district, box, stoneMaterial, houses.length);
    const cityFlatRoof = createCityInstance(district, box, roofMaterial, flatHouses.length);
    const cityPitchedRoof = createCityInstance(district, roofCone, roofMaterial, pitchedHouses.length);
    const cityParapets = createCityInstance(district, box, stoneMaterial, flatHouses.length * 4);
    const cityDoors = createCityInstance(district, box, woodMaterial, houses.length);
    const cityDoorFrames = createCityInstance(district, box, stoneMaterial, houses.length);
    const cityWindowFrames = createCityInstance(district, box, woodMaterial, windowCount);
    const cityWindows = createCityInstance(district, box, glassMaterial, windowCount);
    const cityBands = createCityInstance(district, box, stoneMaterial, bandCount);
    const cityBalconies = createCityInstance(district, box, woodMaterial, balconyCount * 2);
    const cityTanks = createCityInstance(district, tankGeometry, woodMaterial, tanks.length);
    const citySheds = createCityInstance(district, box, wallMaterial, sheds.length);
    const cityAwnings = createCityInstance(district, box, woodMaterial, awnings.length);
    const cityAlleys = createCityInstance(district, box, alleyMaterial, alleyCount);

    let foundationIndex = 0, wallIndex = 0, flatRoofIndex = 0, pitchedRoofIndex = 0;
    let parapetIndex = 0, doorIndex = 0, doorFrameIndex = 0, windowIndex = 0;
    let bandIndex = 0, balconyIndex = 0, tankIndex = 0, shedIndex = 0, awningIndex = 0;

    for (const house of houses) {
      const { x, y, z, width, depth, totalHeight, yaw } = house;
      const frontX = Math.sin(yaw);
      const frontZ = Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const facadeDepth = depth / 2 + 0.1;
      const doorX = x + frontX * facadeDepth;
      const doorZ = z + frontZ * facadeDepth;

      setCityInstance(cityFoundation, foundationIndex++, x, y + 0.22, z, width + 0.3, 0.44, depth + 0.3, yaw, "#b8c0bd");
      setCityInstance(cityWall, wallIndex++, x, y + 0.44 + totalHeight / 2, z, width, totalHeight, depth, yaw, house.wallColor);

      if (house.pitched) {
        setCityInstance(cityPitchedRoof, pitchedRoofIndex++, x, y + 0.44 + totalHeight + 1.0, z, width * 0.82, 2.0, depth * 0.82, yaw + Math.PI / 4, house.roofColor);
      } else {
        const roofY = y + 0.44 + totalHeight + 0.18;
        setCityInstance(cityFlatRoof, flatRoofIndex++, x, roofY, z, width + 0.35, 0.36, depth + 0.35, yaw, house.roofColor);
        const railY = roofY + 0.42;
        setCityInstance(cityParapets, parapetIndex++, x + frontX * depth / 2, railY, z + frontZ * depth / 2, width + 0.2, 0.62, 0.22, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x - frontX * depth / 2, railY, z - frontZ * depth / 2, width + 0.2, 0.62, 0.22, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x + rightX * width / 2, railY, z + rightZ * width / 2, 0.22, 0.62, depth + 0.2, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x - rightX * width / 2, railY, z - rightZ * width / 2, 0.22, 0.62, depth + 0.2, yaw, "#d2c5ae");
      }

      setCityInstance(cityDoorFrames, doorFrameIndex++, doorX, y + 1.32, doorZ, 1.2, 2.64, 0.24, yaw, "#d8c7a5");
      setCityInstance(cityDoors, doorIndex++, doorX + frontX * 0.05, y + 1.25, doorZ + frontZ * 0.05, 0.92, 2.35, 0.12, yaw, "#68412c");

      for (let floor = 0; floor < house.stories; floor += 1) {
        const windowY = y + floor * 2.82 + 2.0;
        for (const side of [-1, 1]) {
          const offsetX = side * width * 0.25;
          const wx = x + rightX * offsetX + frontX * facadeDepth;
          const wz = z + rightZ * offsetX + frontZ * facadeDepth;
          setCityInstance(cityWindowFrames, windowIndex, wx, windowY, wz, 1.25, 1.45, 0.24, yaw, "#805338");
          setCityInstance(cityWindows, windowIndex, wx + frontX * 0.07, windowY, wz + frontZ * 0.07, 1.0, 1.18, 0.1, yaw);
          windowIndex += 1;
        }
      }

      for (let floor = 1; floor < house.stories; floor += 1) {
        setCityInstance(cityBands, bandIndex++, doorX, y + floor * 2.82 + 0.25, doorZ, width + 0.2, 0.14, 0.14, yaw, "#e8d4b7");
      }

      if (house.balcony) {
        for (let floor = 1; floor < house.stories; floor += 1) {
          const balconyY = y + floor * 2.82 + 0.38;
          const balconyX = x + frontX * (depth / 2 + 0.45);
          const balconyZ = z + frontZ * (depth / 2 + 0.45);
          setCityInstance(cityBalconies, balconyIndex++, balconyX, balconyY, balconyZ, 2.25, 0.14, 0.85, yaw, "#805335");
          setCityInstance(cityBalconies, balconyIndex++, balconyX + frontX * 0.42, balconyY + 0.42, balconyZ + frontZ * 0.42, 2.25, 0.62, 0.12, yaw, "#bd8b5d");
        }
      }

      if (house.waterTank) {
        setCityInstance(cityTanks, tankIndex++, x + rightX * width * 0.24, y + 0.44 + totalHeight + 0.95, z - frontZ * depth * 0.18, 1.18, 1.35, 1.18, yaw, "#5b7771");
      }
      if (house.roofShed) {
        setCityInstance(citySheds, shedIndex++, x - rightX * width * 0.22, y + 0.44 + totalHeight + 0.88, z - frontZ * depth * 0.2, width * 0.28, 1.5, depth * 0.25, yaw, "#c0a785");
      }
      if (house.shop) {
        setCityInstance(cityAwnings, awningIndex++, doorX + frontX * 0.42, y + 2.52, doorZ + frontZ * 0.42, width * 0.72, 0.2, 0.75, yaw, house.awningColor);
      }
    }

    let alleyIndex = 0;
    const firstLocalX = GRID_START + minCol * STEP - centerX;
    const firstLocalZ = GRID_START + minRow * STEP - centerZ;
    for (let lane = 0; lane <= chunkColumns; lane += 1) {
      const localX = firstLocalX + (lane - 0.5) * STEP;
      const worldX = centerX + localX;
      const y = terrainHeight(worldX, centerZ) - baseY + 0.035;
      setCityInstance(cityAlleys, alleyIndex++, localX, y, 0, 1.32, 0.07, chunkRows * STEP + 1.32, 0, "#92795c");
    }
    for (let lane = 0; lane <= chunkRows; lane += 1) {
      const localZ = firstLocalZ + (lane - 0.5) * STEP;
      const worldZ = centerZ + localZ;
      const y = terrainHeight(centerX, worldZ) - baseY + 0.035;
      setCityInstance(cityAlleys, alleyIndex++, 0, y, localZ, chunkColumns * STEP + 1.32, 0.07, 1.32, 0, "#92795c");
    }

    const instanceChecks = [
      [cityFoundation, foundationIndex], [cityWall, wallIndex],
      [cityFlatRoof, flatRoofIndex], [cityPitchedRoof, pitchedRoofIndex],
      [cityParapets, parapetIndex], [cityDoors, doorIndex],
      [cityDoorFrames, doorFrameIndex], [cityWindowFrames, windowIndex],
      [cityWindows, windowIndex], [cityBands, bandIndex],
      [cityBalconies, balconyIndex], [cityTanks, tankIndex],
      [citySheds, shedIndex], [cityAwnings, awningIndex],
      [cityAlleys, alleyIndex]
    ];
    for (const [mesh, actual] of instanceChecks) {
      if ((mesh?.count || 0) !== actual) {
        throw new Error("Instancias de barrio desincronizadas: " + (mesh?.count || 0) + " vs " + actual);
      }
    }

    for (const mesh of district.children) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    world.add(district);
    cityNeighborhoods.push({ group: district, x: centerX, z: centerZ });
  }

  console.info("King's Questers: " + houseCount + " casas densas en todo el reino (" +
    twoStoryCount + " de dos pisos y " + threeStoryCount + " de tres).");
}

function updateCityNeighborhoodVisibility() {
  const cameraX = camera.position.x;
  const cameraZ = camera.position.z;
  for (const district of cityNeighborhoods) {
    district.group.visible = Math.hypot(cameraX - district.x, cameraZ - district.z) < 520;
  }
}

function addEnvironment() {
  addGround();
  addEasternRiverAndBridge();

  // Avenidas principales y calles de los nuevos barrios.
  addRoadStrip(0, 60, 0, -16, 5.4);
  addRoadStrip(-2, 7, -15, 7, 4.0);
  addRoadStrip(2, 7, 15, 7, 4.0);
  addRoadStrip(-15, 6, -15, -11, 3.5);
  addRoadStrip(15, 6, 15, -11, 3.5);
  addRoadStrip(0, -11, 0, -17, 4.2);
  addRoadStrip(-3, 18, -22, 18, 3.2);
  addRoadStrip(3, 18, 22, 18, 3.2);
  addRoadStrip(-62, -39, 62, -39, 4.2);
  addRoadStrip(-62, 36, 62, 36, 4.2);
  addRoadStrip(-44, -60, -44, 61, 3.8);
  addRoadStrip(44, -60, 44, 61, 3.8);
  addRoadStrip(-62, 57, 62, 57, 3.4);
  addRoadStrip(-34, -39, -34, -47, 3.2);
  addRoadStrip(34, -39, 34, -47, 3.2);
  addRoadStrip(44, -39, 44, -57, 3.1);
  addRoadStrip(0, -57, 44, -57, 3.1);
  addRoadStrip(-44, -13, -51, -13, 3.0);
  addRoadStrip(44, -13, 51, -13, 3.0);
  addRoadStrip(-44, 30, -51, 30, 3.0);
  addRoadStrip(44, 30, 51, 30, 3.0);
  addRoadStrip(-34, 36, -34, 44, 3.2);
  addRoadStrip(34, 36, 34, 44, 3.2);
  addRoadStrip(-54, -39, -54, -45, 2.8);
  addRoadStrip(54, -39, 54, -45, 2.8);
  addRoadStrip(-44, -32, -48, -32, 2.8);
  addRoadStrip(44, -32, 48, -32, 2.8);
  addRoadStrip(-44, 5, -50, 5, 2.8);
  addRoadStrip(44, 5, 50, 5, 2.8);
  addRoadStrip(-44, 43, -50, 43, 2.8);
  addRoadStrip(44, 43, 50, 43, 2.8);

  addCastle();
  addWallsAndGate();
  addGiantTree();
  addGrandCathedral();
  addCeremonialBoulevard();

  // Distrito central: comercio, oficios y viviendas originales.
  addHouse("Taberna", -17, 7, "#c9ad83", "#78483b", 7.5, 6.5, 4.2);
  addHouse("Herrería", 17, 7, "#b9a17d", "#4e5557", 7.3, 6.5, 4.0);
  addHouse("Herbalista", -17, -11, "#d3c49f", "#64734b", 6.8, 6.0, 3.9);
  addHouse("Mercado", 17, -11, "#d5bd91", "#9a6040", 7.4, 6.2, 4.0);
  addHouse("Casa del pueblo", -27, -4, "#d8c39a", "#5d6b70", 6.4, 5.8, 3.8);
  addHouse("Casa del pueblo", 27, -4, "#d9c69d", "#865345", 6.4, 5.8, 3.8);
  addHouse("Casa del pueblo", -27, 22, "#d8c39a", "#68774f", 6.6, 6.0, 3.9);
  addHouse("Casa del pueblo", 27, 22, "#d8c39a", "#68774f", 6.6, 6.0, 3.9);

  // Distrito norte: aventureros, defensa, templo y familias nobles.
  addHouse("Gremio de aventureros", -34, -52, "#c9b18a", "#6c493c", 10.2, 8.2, 5.2);
  addHouse("Cuarteles", 34, -52, "#b9b19b", "#59636a", 10.0, 8.2, 5.1);
  addHouse("Templo", -68, -63, "#d8d0ba", "#687c78", 11.5, 9.0, 5.8);
  addHouse("Carpintería", -53, -16, "#c5a47b", "#78543c", 8.2, 6.8, 4.2);
  addHouse("Residencia noble", 53, -16, "#d8c7a6", "#73504a", 9.0, 7.2, 4.8);

  // Distrito sur: producción, salud, almacenamiento y establos.
  addHouse("Almacén real", -53, 27, "#bda77f", "#6c5945", 8.5, 7.2, 4.2);
  addHouse("Hospital", 53, 27, "#ddd3b8", "#71836a", 8.8, 7.4, 4.5);
  addHouse("Establos", -34, 48, "#b99a72", "#765039", 10.2, 8.5, 4.5);
  addHouse("Granja", 34, 48, "#c8b58c", "#718052", 10.5, 8.8, 4.4);

  // Más viviendas para dar escala a la ciudad.
  const homes = [
    [-54, 5], [54, 5], [-54, -48], [54, -48],
    [-54, 43], [54, 43], [-19, 58], [19, 58],
    [-50, -32], [50, -32],
    [-42, -2], [42, -2], [-42, 19], [42, 19],
    [-43, -25], [43, -25], [-18, 31], [18, 31],
    [-18, 44], [18, 44], [-60, 15], [60, 15]
  ];
  homes.forEach(([x, z], index) => {
    const palettes = [
      ["#efc36d", "#b83e2f"], ["#e99b77", "#326f9d"],
      ["#84c7b6", "#4a4f96"], ["#d5a7dc", "#784b92"],
      ["#f0dc91", "#3f8654"], ["#e59d44", "#3f6099"],
      ["#a8c8ef", "#a13e42"], ["#efb1a1", "#4c7c54"]
    ];
    const [wall, roof] = palettes[index % palettes.length];
    addHouse("Casa del pueblo", x, z, wall, roof, 6.5 + (index % 3) * 0.25, 5.8, 3.8 + (index % 2) * 0.2);
  });

  addVillager(-14, 13, "#9a5948", "Marta, la panadera", "«Majestad, el mercado está tranquilo hoy. Ojalá lleguen nuevos aventureros pronto». ");
  addVillager(14, 15, "#54717b", "Tomás, el campesino", "«Majestad, mis campos están creciendo bien. Pero necesito protegerlos de los lobos». ");
  addVillager(-22, 16, "#6c7950", "Aldo, el viajero", "«He oído historias de ruinas antiguas más allá de las murallas». ");
  addVillager(22, -1, "#8b6545", "Elena, la mercader", "«Puedo conseguir mercancías de otros reinos cuando el comercio esté abierto». ");
  addVillager(-34, -43, "#526b86", "Bruno, maestro del gremio", "«El gremio está abierto, Majestad. Siempre buscamos héroes dispuestos a explorar tierras peligrosas». ");
  addVillager(34, -43, "#59665d", "Capitana del cuartel", "«Puedo entrenar guardias y organizar patrullas para proteger a los habitantes». ");
  addVillager(-34, 57, "#8a684d", "Cuidador de establos", "«Tenemos caballos listos para las caravanas y los viajes del reino». ");
  addVillager(34, 58, "#647b4e", "Granjera", "«Una buena cosecha mantiene contento al pueblo y lleno el almacén real». ");
  addVillager(-10, 17, "#e08a56", "Inés, la costurera", "«Estoy cosiendo capas nuevas para quienes sirven a la corona». ");
  addVillager(10, 17, "#3d91b5", "Mateo, el aprendiz", "«Algún día voy a convertirme en un gran artesano». ");
  addVillager(-22, 30, "#b45a74", "Rosa, la florista", "«Las fiestas del reino merecen plazas llenas de color». ");
  addVillager(22, 30, "#d3a33c", "Hugo, el comerciante", "«Los caminos seguros atraen viajeros y mejores negocios». ");
  addVillager(-43, 8, "#497f5b", "Ema, la molinera", "«El molino necesita grano para mantener la harina en movimiento». ");
  addVillager(43, 8, "#8d5ca8", "Baltasar, el escribano", "«Puedo ayudar a ordenar los registros y las cuentas del reino». ");
  addVillager(-44, -26, "#d16d42", "Nico, el mensajero", "«Traigo noticias de los caminos y de las aldeas vecinas». ");
  addVillager(44, -26, "#4f83c2", "Clara, la curandera", "«Las hierbas correctas pueden salvar a un viajero enfermo». ");
  addVillager(-20, 42, "#ad6542", "Pedro, el leñador", "«Hay madera de sobra en el bosque, pero hacen falta buenos caminos». ");
  addVillager(20, 42, "#79a84d", "Lina, la pastora", "«Mis ovejas necesitan pastos tranquilos y protección». ");
  addVillager(-8, -49, "#a65d8b", "Vera, la exploradora", "«Más allá de las murallas hay ruinas que nadie se anima a visitar». ");
  addVillager(8, -49, "#5274a8", "Damián, el guardia", "«La frontera está tranquila, pero nunca debemos bajar la guardia». ");
  addVillager(-24, -46, "#bd8746", "Rufino, el carretero", "«Puedo llevar mercancías hasta los pueblos más alejados». ");
  addVillager(24, -46, "#568e73", "Ada, la aprendiz de maga", "«Estoy estudiando viejos símbolos que encontré en un libro del templo». ");

  // Outlying hamlets, forest belts and the wildlands beyond the old town.
  addOuterWildlands();
  addDenseNeighborhoods();
  addRoadStrip(-44, 57, -135, 155, 5.2);
  addRoadStrip(44, 57, 125, 125, 5.2);
  addRoadStrip(44, -39, 128, -155, 5.2);
  addRoadStrip(0, 60, 0, 137, 7.0);

  // Iluminación y vegetación de los barrios.
  for (const z of [-39, 7, 36, 57]) {
    addLantern(-8, z);
    addLantern(8, z);
  }
  addLantern(-44, -22);
  addLantern(44, -22);
  addLantern(-44, 23);
  addLantern(44, 23);

  const treeSpots = [
    [-63, -61], [-57, -62], [-62, -28], [-63, 2], [-62, 48], [-61, 63],
    [63, -61], [57, -62], [62, -28], [63, 2], [62, 48], [61, 63],
    [-25, -66], [-17, -66], [-8, -66], [8, -66], [18, -66], [26, -66],
    [-25, 66], [-17, 66], [-8, 66], [8, 66], [18, 66], [26, 66],
    [-60, -48], [-60, -5], [-60, 17], [-60, 39],
    [60, -48], [60, -5], [60, 17], [60, 39]
  ];
  treeSpots.forEach((spot, index) => addTree(spot[0], spot[1], 0.86 + Math.random() * 0.48, index));
  const newTreeSpots = [
    [-64, -40], [64, -40], [-64, -15], [64, -15], [-64, 18], [64, 18],
    [-55, -60], [55, -60], [-49, -62], [49, -62],
    [-52, 63], [-40, 63], [-28, 63], [28, 63], [40, 63], [52, 63],
    [-22, -62], [22, -62], [-31, -57], [31, -57],
    [-24, -12], [24, -12], [-25, 28], [25, 28],
    [-60, 29], [60, 29], [-60, -20], [60, -20]
  ];
  newTreeSpots.forEach((spot, index) => addTree(spot[0], spot[1], 0.9 + Math.random() * 0.5, index + 37));
}

function addLights() {
  const hemisphere = new THREE.HemisphereLight("#e5f4f0", "#64734f", 2.0);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight("#fff0d1", 3.1);
  sun.position.set(-24, 40, 20);
  sun.castShadow = false;
  sun.shadow.camera.left = -88;
  sun.shadow.camera.right = 88;
  sun.shadow.camera.top = 88;
  sun.shadow.camera.bottom = -88;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
}

function createFallbackKing() {
  const group = new THREE.Group();
  addMesh(group, new THREE.CylinderGeometry(0.42, 0.5, 1.15, 7), material("#344d70"), { x: 0, y: 0.8, z: 0 });
  addMesh(group, new THREE.SphereGeometry(0.34, 9, 7), material("#e5bd95"), { x: 0, y: 1.62, z: 0 });
  addMesh(group, new THREE.ConeGeometry(0.33, 0.54, 5), material("#d7b35f"), { x: 0, y: 2.08, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.5, 0.2, 0.56), material("#d7b35f"), { x: 0, y: 1.94, z: 0 });
  return group;
}

function setActiveAnimation(nextAction, playbackRate = 1) {
  if (!nextAction) return;
  nextAction.timeScale = playbackRate;
  if (activeAction === nextAction) return;
  if (activeAction) activeAction.fadeOut(0.24);
  nextAction.reset().fadeIn(0.24).play();
  activeAction = nextAction;
}

function loadKing() {
  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    loadingCopy.textContent = "Cargando al rey...";
    loader.load(
      kingModelUrl,
      (gltf) => {
        kingModel = gltf.scene;
        const bounds = new THREE.Box3().setFromObject(kingModel);
        const size = new THREE.Vector3();
        bounds.getSize(size);
        const height = Math.max(size.y, 0.01);
        const scale = 1.85 / height;
        kingModel.scale.setScalar(scale);
        kingModel.position.y = -bounds.min.y * scale;

        kingModel.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        // El modelo viene con una espada acoplada al hueso Weapon. La ocultamos
        // sin tocar el rig ni las animaciones del personaje.
        const weapon = kingModel.getObjectByName("Weapon");
        if (weapon) weapon.visible = false;

        player.add(kingModel);

        if (gltf.animations && gltf.animations.length) {
          mixer = new THREE.AnimationMixer(kingModel);
          const normalizeName = (name) => name.toLowerCase().replaceAll(" ", "").replaceAll("_", "").replaceAll("-", "");
          const findClip = (predicate) => gltf.animations.find((clip) => predicate(normalizeName(clip.name)));
          const idleClip = findClip((name) => /idle|stand|breath|wait/.test(name)) || gltf.animations[0];
          const golemWalkClip = findClip((name) => name === "walkgolem");
          const sprintClip = findClip((name) => name === "sprint");
          const fallbackWalkClip = findClip((name) => name === "walk") || gltf.animations[Math.min(1, gltf.animations.length - 1)];

          idleAction = mixer.clipAction(idleClip);
          walkAction = mixer.clipAction(golemWalkClip || fallbackWalkClip);
          sprintAction = mixer.clipAction(sprintClip || golemWalkClip || fallbackWalkClip);
          idleAction.timeScale = 0.8;
          walkAction.timeScale = 1.65;
          sprintAction.timeScale = 0.72;
          idleAction.play();
          activeAction = idleAction;
        }

        loadingCopy.textContent = "El rey está listo.";
        resolve();
      },
      (event) => {
        if (event.total) {
          const percent = Math.round((event.loaded / event.total) * 100);
          loadingProgress.style.width = percent + "%";
        }
      },
      (error) => {
        console.error("No se pudo cargar el GLB del rey:", error);
        kingModel = createFallbackKing();
        player.add(kingModel);
        loadingCopy.textContent = "Usando modelo provisional.";
        resolve();
      }
    );
  });
}

function isBlocked(x, z) {
  if (activeInterior) {
    const origin = activeInterior.origin;
    return x - origin.x < -8.1 || x - origin.x > 8.1 || z < -7.1 || z > 7.1;
  }
  if (x < -KINGDOM_EDGE + 4 || x > KINGDOM_EDGE - 4 || z < -KINGDOM_EDGE + 4 || z > KINGDOM_EDGE - 4) return true;
  if (isInsideCircularCollider(x, z, 0.55)) return true;
  const nearby = colliderBuckets.get(colliderCellKey(x, z)) || [];
  return nearby.some((box) => x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ);
}

function updatePlayer(delta) {
  if (dialogOpen) return;

  const input = new THREE.Vector3(
    (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0),
    0,
    (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) - (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0)
  );

  const moving = input.lengthSq() > 0;
  if (moving) {
    input.normalize();
    const forward = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    const right = new THREE.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));
    const direction = new THREE.Vector3()
      .addScaledVector(right, input.x)
      .addScaledVector(forward, -input.z)
      .normalize();

    const running = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const speed = running ? 4.0 : 2.45;
    const nextX = player.position.x + direction.x * speed * delta;
    const nextZ = player.position.z + direction.z * speed * delta;

    if (!isBlocked(nextX, player.position.z)) player.position.x = nextX;
    if (!isBlocked(player.position.x, nextZ)) player.position.z = nextZ;
    if (!activeInterior) player.position.y = terrainHeight(player.position.x, player.position.z);

    // El GLB mira en sentido opuesto al que espera el controlador: quitamos
    // el giro de 180 grados para que el rey mire hacia donde se desplaza.
    player.rotation.y = Math.atan2(direction.x, direction.z);
    if (running) {
      setActiveAnimation(sprintAction || walkAction, 0.72);
    } else {
      setActiveAnimation(walkAction, 1.65);
    }
  } else if (idleAction) {
    setActiveAnimation(idleAction, 0.8);
  }

  if (!activeInterior) player.position.y = terrainHeight(player.position.x, player.position.z);
  if (mixer) mixer.update(delta);
}

function isVillagerPositionBlocked(x, z) {
  if (x < -KINGDOM_EDGE + 25 || x > KINGDOM_EDGE - 25 || z < -KINGDOM_EDGE + 25 || z > KINGDOM_EDGE - 25) return true;
  if (isInsideCircularCollider(x, z, 0.6)) return true;
  const nearby = colliderBuckets.get(colliderCellKey(x, z)) || [];
  return nearby.some((box) => x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ);
}

function updateVillagers(delta) {
  villagers.forEach((villager) => {
    villager.phase += delta * 0.35;
    const nextX = villager.home.x + Math.sin(villager.phase) * villager.radius;
    const nextZ = villager.home.z + Math.cos(villager.phase * 0.7) * villager.radius * 0.55;
    const currentX = villager.group.position.x;
    const currentZ = villager.group.position.z;
    let targetX = currentX;
    let targetZ = currentZ;

    if (!isVillagerPositionBlocked(nextX, nextZ)) {
      targetX = nextX;
      targetZ = nextZ;
    } else if (!isVillagerPositionBlocked(nextX, currentZ)) {
      targetX = nextX;
    } else if (!isVillagerPositionBlocked(currentX, nextZ)) {
      targetZ = nextZ;
    }

    if (targetX !== currentX || targetZ !== currentZ) {
      villager.group.position.set(targetX, terrainHeight(targetX, targetZ), targetZ);
      const directionX = targetX - currentX;
      const directionZ = targetZ - currentZ;
      villager.group.rotation.y = Math.atan2(directionX, directionZ);
    }
    if (Math.hypot(villager.group.position.x - camera.position.x, villager.group.position.z - camera.position.z) < 420) {
      villager.animationMixer?.update(delta);
    }
  });
}

function updateCamera(delta) {
  const target = new THREE.Vector3(
    player.position.x,
    player.position.y + (firstPerson ? 1.62 : 1.4),
    player.position.z
  );
  if (firstPerson) {
    const forward = new THREE.Vector3(
      -Math.sin(cameraYaw) * Math.cos(cameraPitch),
      Math.sin(cameraPitch),
      -Math.cos(cameraYaw) * Math.cos(cameraPitch)
    );
    camera.position.lerp(target, 1 - Math.exp(-14 * delta));
    camera.lookAt(target.clone().add(forward.multiplyScalar(24)));
    return;
  }

  const distance = 10.5;
  const height = 5.1 + cameraPitch * 3.5;
  const offset = new THREE.Vector3(
    Math.sin(cameraYaw) * distance,
    height,
    Math.cos(cameraYaw) * distance
  );
  const desiredPosition = target.clone().add(offset);
  camera.position.lerp(desiredPosition, 1 - Math.exp(-5.5 * delta));
  camera.lookAt(target);
}


const INTERACTION_CELL_SIZE = 80;
const interactableBuckets = new Map();

function buildInteractableBuckets() {
  interactableBuckets.clear();
  for (const item of interactables) {
    const key = Math.floor(item.x / INTERACTION_CELL_SIZE) + ":" + Math.floor(item.z / INTERACTION_CELL_SIZE);
    if (!interactableBuckets.has(key)) interactableBuckets.set(key, []);
    interactableBuckets.get(key).push(item);
  }
}

function nearbyInteractables(x, z) {
  const cellX = Math.floor(x / INTERACTION_CELL_SIZE);
  const cellZ = Math.floor(z / INTERACTION_CELL_SIZE);
  const nearby = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      const bucket = interactableBuckets.get((cellX + dx) + ":" + (cellZ + dz));
      if (bucket) nearby.push(...bucket);
    }
  }
  if (exitInteractable) nearby.push(exitInteractable);
  return nearby;
}



function updateNearby() {
  let best = null;
  let bestDistance = Infinity;
  for (const item of nearbyInteractables(player.position.x, player.position.z)) {
    const distance = Math.hypot(player.position.x - item.x, player.position.z - item.z);
    if (distance < item.radius && distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }

  nearestInteractable = best;
  if (best && !dialogOpen) {
    promptElement.classList.remove("hidden");
    promptLabel.textContent = best.action === "enter" ? "Entrar: " + best.name : best.action === "exit" ? "Salir al reino" : best.name;
  } else {
    promptElement.classList.add("hidden");
  }

  if (activeInterior) {
    locationName.textContent = "Interior: " + activeInterior.name;
  } else if (Math.hypot(player.position.x - CATHEDRAL_CENTER_X, player.position.z - CATHEDRAL_CENTER_Z) < 165) {
    locationName.textContent = "Gran Catedral de Albor";
  } else if (Math.hypot(player.position.x - CASTLE_CENTER_X, player.position.z - CASTLE_CENTER_Z) < 125) {
    locationName.textContent = "Castillo real";
  } else if (Math.hypot(player.position.x, player.position.z - 4) < 48) {
    locationName.textContent = "Plaza del reino";
  } else if (Math.abs(player.position.x - 192) < 24) {
    locationName.textContent = "Ribera del Este";
  } else if (Math.abs(player.position.x) > 245 || Math.abs(player.position.z) > 245) {
    locationName.textContent = "Tierras exteriores";
  } else if (player.position.z < -90) {
    locationName.textContent = "Distrito norte";
  } else if (player.position.z > 90) {
    locationName.textContent = "Distrito sur";
  } else if (Math.abs(player.position.x) > 85) {
    locationName.textContent = "Barrios residenciales";
  } else {
    locationName.textContent = "Calles de Albor";
  }
}

function openDialog(item) {
  if (!item) return;
  dialogOpen = true;
  promptElement.classList.add("hidden");
  dialogTitle.textContent = item.name;
  dialogCopy.textContent = item.description;
  dialogHint.textContent = item.hint || "Esta interacción se ampliará más adelante.";
  dialogBackdrop.classList.remove("hidden");
}

function closeDialog() {
  dialogOpen = false;
  dialogBackdrop.classList.add("hidden");
}

function showToast(message) {
  toastElement.textContent = message;
  toastElement.classList.remove("hidden");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toastElement.classList.add("hidden"), 2600);
}

function toggleCameraMode() {
  firstPerson = !firstPerson;
  if (kingModel) kingModel.visible = !firstPerson;
  showToast(firstPerson ? "Vista en primera persona" : "Vista en tercera persona");
}

function interact() {
  if (dialogOpen) return;
  if (nearestInteractable) {
    if (nearestInteractable.action === "exit") { leaveInterior(); return; }
    if (nearestInteractable.action === "enter") { enterInterior(nearestInteractable); return; }
    openDialog(nearestInteractable);
  } else {
    showToast("No hay nadie cerca para interactuar.");
  }
}

function onKeyDown(event) {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.code === "KeyE" && !event.repeat) interact();
  if (event.code === "KeyF" && !event.repeat && !dialogOpen) toggleCameraMode();
  if (event.code === "Escape" && dialogOpen) closeDialog();
}

function onKeyUp(event) {
  keys.delete(event.code);
}

function onPointerDown(event) {
  if (event.button !== 0 || dialogOpen) return;
  dragPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  renderer.domElement.setPointerCapture(event.pointerId);
}

function onPointerMove(event) {
  if (!dragPointer || dragPointer.id !== event.pointerId) return;
  const dx = event.clientX - dragPointer.x;
  const dy = event.clientY - dragPointer.y;
  dragPointer.x = event.clientX;
  dragPointer.y = event.clientY;
  cameraYaw -= dx * 0.006;
  cameraPitch = THREE.MathUtils.clamp(cameraPitch + dy * 0.0018, -0.08, 0.62);
}

function onPointerUp(event) {
  if (dragPointer && dragPointer.id === event.pointerId) dragPointer = null;
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
}

let cityVisibilityTimer = 0;
function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  elapsed += delta;
  updatePlayer(delta);
  updateCamera(delta);
  updateNearby();
  updateVillagers(delta);
  cityVisibilityTimer += delta;
  if (cityVisibilityTimer > 0.35) {
    updateCityNeighborhoodVisibility();
    cityVisibilityTimer = 0;
  }
  renderer.render(scene, camera);
}

async function start() {
  addLights();
  addEnvironment();
  buildInteractableBuckets();
  loadRandomVillagerModels();
  camera.position.set(0, 6.2, 39);
  camera.lookAt(0, 2, 23);

  await loadKing();
  loadingProgress.style.width = "100%";
  loadingCopy.textContent = "Entrando al reino...";
  window.setTimeout(() => loadingElement.classList.add("fade-out"), 350);

  document.querySelector("#dialog-close").addEventListener("click", closeDialog);
  dialogBackdrop.addEventListener("click", (event) => {
    if (event.target === dialogBackdrop) closeDialog();
  });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("resize", onResize);
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerUp);

  animate();
}

start().catch((error) => {
  console.error("No se pudo iniciar King's Questers:", error);
  loadingCopy.textContent = "No se pudo iniciar el reino. Revisá la consola.";
});