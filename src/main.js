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
scene.background = new THREE.Color("#b9c7c7");
scene.fog = new THREE.Fog("#b9c7c7", 70, 148);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.01, 190);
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
const undergroundPassageSegments = [];
const villagers = [];
const keys = new Set();
const movePad = document.querySelector("#move-pad");
const moveStick = document.querySelector("#move-stick");
const runTouch = document.querySelector("#run-touch");
const interactTouch = document.querySelector("#interact-touch");
const cameraTouch = document.querySelector("#camera-touch");
let joystickPointer = null;
let buildingSerial = 0;

const KINGDOM_SIZE = 1400;
const KINGDOM_EDGE = 650;
const SETTLEMENT_SPREAD = 3.8;
const CASTLE_CENTER_X = -160;
const CASTLE_CENTER_Z = -150;
const RIFTEN_BASELINE = -18;
const RIFTEN_TUNNEL_FLOOR = RIFTEN_BASELINE - 34;
const RIFTEN_TUNNEL_WIDTH = 26;
const RIFTEN_TUNNEL_HEIGHT = 26;
const RIFTEN_UNDERGROUND_ACCESS = [
  {
    name: "Escalera de la Puerta Norte",
    surfaceX: 20, surfaceZ: -184, tunnelX: 20, tunnelZ: -146,
    description: "Una escalera de piedra desciende bajo las murallas y conecta con la antigua red de pasajes de Riften."
  },
  {
    name: "Bajada del Muelle Viejo",
    surfaceX: -184, surfaceZ: -60, tunnelX: -146, tunnelZ: -60,
    description: "Una entrada escondida entre almacenes conduce a los túneles de contrabandistas bajo los muelles."
  },
  {
    name: "Pozo de la Fortaleza",
    surfaceX: 92, surfaceZ: 180, tunnelX: 95, tunnelZ: 142,
    description: "Un acceso secreto bajo la colina permite salir de la fortaleza directamente a los pasajes antiguos."
  }
];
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
world.scale.setScalar(0.1);
scene.add(world);

const player = new THREE.Group();
player.scale.setScalar(10);
world.add(player);
player.position.set(0, 0, -184);

let kingModel = null;
let mixer = null;
let idleAction = null;
let walkAction = null;
let sprintAction = null;
let activeAction = null;
let cameraYaw = Math.PI;
let cameraPitch = 0.16;
let dragPointer = null;
let nearestInteractable = null;
let dialogOpen = false;
let toastTimeout = null;
let elapsed = 0;
let activeInterior = null;
let exitInteractable = null;
let isUnderground = false;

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

function worldWalkHeight(x, z) {
  const dockLevels = [-128, -20, 88];
  if (x >= -258 && x <= -155 && dockLevels.some((dockZ) => Math.abs(z - dockZ) < 2.9)) return terrainHeight(x, z) + 0.35;
  if (x >= -162 && x <= -48 && dockLevels.some((dockZ) => Math.abs(z - dockZ) < 2.7)) return terrainHeight(x, z) + 0.24;
  if (x >= -126 && x <= -56 && [-145, -78, -10, 58, 116].some((walkZ) => Math.abs(z - walkZ) < 1.9)) return terrainHeight(x, z) + 0.20;
  if (x >= -64 && x <= -58 && z >= -162 && z <= 136) return terrainHeight(x, z) + 0.20;
  if (x >= -34 && x <= 78 && Math.abs(z + 455) < 4.2) {
    const t = THREE.MathUtils.clamp((x + 34) / 112, 0, 1);
    return THREE.MathUtils.lerp(16, 23, t);
  }
  return terrainHeight(x, z);
}
function terrainHeight(x, z) {
  const riftenBlend = 1 - smoothTerrainStep(178, 258, Math.hypot(x, z));
  const whiterunBlend = 1 - smoothTerrainStep(150, 235, Math.hypot(x - 430, z - 25));
  const winterTownBlend = 1 - smoothTerrainStep(118, 178, Math.hypot(x + 150, z + 440));
  const winterCollegeBlend = 1 - smoothTerrainStep(62, 112, Math.hypot(x - 112, z + 455));
  const cityBlend = Math.max(riftenBlend, whiterunBlend, winterTownBlend, winterCollegeBlend);

  const lowRoll =
    Math.sin(x * 0.024 + z * 0.018) * 0.42 +
    Math.cos(z * 0.031 - x * 0.017) * 0.28;
  const ridge =
    Math.sin(x * 0.014 + z * 0.009) * 8.5 +
    Math.cos(z * 0.021 - x * 0.012) * 6.0 +
    Math.sin(x * 0.038) * Math.cos(z * 0.029) * 3.0;
  const ridgeLine = Math.pow(Math.max(0, Math.sin(x * 0.012 + z * 0.018)), 2) * 9.0;

  // Carrera Blanca asciende en tres terrazas: Llanura, Viento y Nube.
  const plainsToWind = 11 * (1 - smoothTerrainStep(20, 60, z));
  const windToCloud = 12 * (1 - smoothTerrainStep(-65, -25, z));
  const whiterunElevation = (plainsToWind + windToCloud) * whiterunBlend;

  // Hibernalia ocupa dos mesetas rocosas separadas por una garganta marina.
  const winterholdElevation = 16 * winterTownBlend + 23 * winterCollegeBlend;
  const winterRidge = Math.pow(Math.max(0, Math.sin((x + 120) * 0.03 + (z + 470) * 0.018)), 2) * 2.8;
  const westShore = smoothTerrainStep(148, 222, -x);

  // Riften queda encajada en una cuenca; el borde exterior forma colinas.
  const riftenRadius = Math.hypot(x, z);
  const riftenBasin = -18 * (1 - smoothTerrainStep(280, 420, riftenRadius));
  const riftenRim = Math.exp(-Math.pow((riftenRadius - 448) / 52, 2)) * 11.0;
  const riftenFoothills = (
    Math.sin(x * 0.018 + z * 0.025) * 3.2 +
    Math.cos(z * 0.032 - x * 0.021) * 2.4 +
    Math.sin(x * 0.053) * Math.cos(z * 0.046) * 1.1
  ) * smoothTerrainStep(205, 265, riftenRadius) *
    (1 - smoothTerrainStep(380, 475, riftenRadius));

  // La fortaleza del Jarl se levanta sobre una meseta rocosa dominante.
  const fortressDistance = Math.hypot(x - 120, z - 151);
  const fortressPlateau = 76 * (1 - smoothTerrainStep(92, 180, fortressDistance));
  const fortressRidges =
    Math.sin(x * 0.075 + z * 0.042) * 1.6 *
    (1 - smoothTerrainStep(35, 180, fortressDistance));

  // Un gran acantilado natural recorre el borde occidental del reino.
  const greatEscarpment = (1 - smoothTerrainStep(-555, -500, x)) *
    (30 + Math.sin(z * 0.035) * 5 + Math.sin(z * 0.091) * 2.2);
  const cliffFoothills = Math.max(0, 1 - smoothTerrainStep(-625, -535, x)) * 4.5;

  return (lowRoll + ridge + ridgeLine) * (1 - cityBlend) +
    whiterunElevation + winterholdElevation + winterRidge * Math.max(winterTownBlend, winterCollegeBlend) +
    riftenBasin + riftenRim + riftenFoothills + fortressPlateau + fortressRidges +
    greatEscarpment + cliffFoothills -
    westShore * 3.2 * (1 - cityBlend);
}
function addGreatCliffDetails() {
  const rock = mats.darkStone || mats.stone;
  const snow = mats.stoneLight || mats.stone;
  const group = new THREE.Group();
  for (let z = -620; z <= 620; z += 22) {
    const x = -535 + Math.sin(z * 0.027) * 8 + Math.sin(z * 0.073) * 3;
    const base = terrainHeight(x, z);
    const height = 27 + Math.sin(z * 0.041) * 5;
    addMesh(group, new THREE.BoxGeometry(8, height, 25), rock, {
      x, y: base - height * 0.48, z
    }, { z: Math.sin(z * 0.025) * 0.08 });
    addMesh(group, new THREE.BoxGeometry(8.8, 1.2, 25.5), snow, {
      x: x + 0.2, y: base + 0.35, z
    });
  }
  world.add(group);
}
function addGround() {
  const size = KINGDOM_SIZE;
  const segments = 352;
  const half = size / 2;
  const positions = [];
  const colors = [];
  const indices = [];
  const color = new THREE.Color();
  const cityStone = new THREE.Color("#777365");
  const meadow = new THREE.Color("#465b42");
  const autumnEarth = new THREE.Color("#77694f");

  for (let iz = 0; iz <= segments; iz += 1) {
    const z = -half + (iz / segments) * size;
    for (let ix = 0; ix <= segments; ix += 1) {
      const x = -half + (ix / segments) * size;
      const height = terrainHeight(x, z);
      positions.push(x, height - 0.16, z);

      const noise = Math.sin(x * 0.11 + z * 0.07) * 0.035 + Math.cos(z * 0.13 - x * 0.05) * 0.025;
      const cityBlend = 1 - smoothTerrainStep(180, 228, Math.max(Math.abs(x), Math.abs(z)));
      const whiterunBlend = 1 - smoothTerrainStep(150, 235, Math.hypot(x - 430, z - 25));
      const winterTownBlend = 1 - smoothTerrainStep(118, 178, Math.hypot(x + 150, z + 440));
      const winterCollegeBlend = 1 - smoothTerrainStep(62, 112, Math.hypot(x - 112, z + 455));
      const winterBlend = Math.max(winterTownBlend, winterCollegeBlend);
      color.copy(meadow).lerp(autumnEarth, 0.32 + Math.sin(x * 0.016 + z * 0.022) * 0.12);
      color.lerp(cityStone, cityBlend * 0.82);
      color.lerp(new THREE.Color("#817761"), whiterunBlend * 0.68);
      color.lerp(new THREE.Color("#b8c5c8"), winterBlend * 0.82);
      if (x < -130 && cityBlend > 0.2) color.lerp(new THREE.Color("#514d43"), 0.22);
      color.r = THREE.MathUtils.clamp(color.r + noise, 0, 1);
      color.g = THREE.MathUtils.clamp(color.g + noise, 0, 1);
      color.b = THREE.MathUtils.clamp(color.b + noise, 0, 1);
      colors.push(color.r, color.g, color.b);
    }
  }

  for (let iz = 0; iz < segments; iz += 1) {
    for (let ix = 0; ix < segments; ix += 1) {
      const a = iz * (segments + 1) + ix;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      const centerX = -half + ((ix + 0.5) / segments) * size;
      const centerZ = -half + ((iz + 0.5) / segments) * size;
      const winterholdSeaGap = centerX > -48 && centerX < 82 && centerZ > -610 && centerZ < -340;
      const undergroundStairwell = RIFTEN_UNDERGROUND_ACCESS.some((route) => {
        const dx = route.tunnelX - route.surfaceX;
        const dz = route.tunnelZ - route.surfaceZ;
        const lengthSq = dx * dx + dz * dz || 1;
        const t = THREE.MathUtils.clamp(
          ((centerX - route.surfaceX) * dx + (centerZ - route.surfaceZ) * dz) / lengthSq,
          0, 1
        );
        const px = route.surfaceX + dx * t;
        const pz = route.surfaceZ + dz * t;
        return Math.hypot(centerX - px, centerZ - pz) < 12.2;
      });
      if (!winterholdSeaGap && !undergroundStairwell) indices.push(a, c, b, b, c, d);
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
  while (forestSpots.length < 148 && attempts < 2400) {
    attempts += 1;
    const angle = random() * Math.PI * 2;
    const radius = 398 + random() * 60;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    forestSpots.push({ x, z, scale: 0.72 + random() * 0.22, variant: Math.floor(random() * 4) });
  }
  const forestTrunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.55, 0.95, 22, 7), mats.trunk, forestSpots.length
  );
  const forestCanopies = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(10, 1),
    new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.96, flatShading: true }),
    forestSpots.length
  );
  const treeColors = ["#287d3d", "#83d14b", "#1d6338", "#c5a83f"];
  const treeDummy = new THREE.Object3D();
  forestSpots.forEach((spot, i) => {
    const groundY = terrainHeight(spot.x, spot.z);
    treeDummy.position.set(spot.x, groundY + 11 * spot.scale, spot.z);
    treeDummy.scale.setScalar(spot.scale);
    treeDummy.rotation.set(0, spot.variant * 0.57, 0);
    treeDummy.updateMatrix();
    forestTrunks.setMatrixAt(i, treeDummy.matrix);
    treeDummy.position.set(spot.x, groundY + 23 * spot.scale, spot.z);
    treeDummy.scale.set(1.35 * spot.scale, 1.45 * spot.scale, 1.35 * spot.scale);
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
    new THREE.DodecahedronGeometry(4.8, 0), material("#737d79", 0.98), 64
  );
  const dummy = new THREE.Object3D();
  let index = 0;
  let rockAttempts = 0;
  while (index < 64 && rockAttempts < 1800) {
    rockAttempts += 1;
    const angle = random() * Math.PI * 2;
    const radius = 382 + random() * 78;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = terrainHeight(x, z);
    if (height < 2.0) continue;
    dummy.position.set(x, height + 0.5, z);
    const scale = 1.0 + random() * 1.7;
    dummy.scale.set(scale * 1.4, scale, scale);
    dummy.rotation.set(random(), random() * Math.PI, random());
    dummy.updateMatrix();
    rocks.setMatrixAt(index++, dummy.matrix);
  }
  rocks.count = index;
  rocks.instanceMatrix.needsUpdate = true;
  world.add(rocks);

  const outposts = [
    ["Posada del Camino", -94, 0, "#cba77b", "#75483d"],
    ["Cabaña del Cazador", 94, 0, "#b79a72", "#526346"],
    ["Aldea del Río", -67, 67, "#d8bd8b", "#527a9d"],
    ["Atalaya del Este", 67, -67, "#a9b2a8", "#46596a"],
    ["Aldea del Ocaso", -12, 94, "#d5ad7b", "#9a4d37"],
    ["Ermita del Bosque", 12, -94, "#c9c4a5", "#566e50"]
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

  // Las casas de los puestos exteriores también deben respetar la escala del rey.
  // Un factor 8 convierte la puerta en una entrada de altura humana y la vivienda
  // en una construcción de unos cinco metros de ancho dentro del mundo.
  const houseScale = 8.0;
  group.scale.setScalar(houseScale);

  const buildingId = "house-" + (++buildingSerial);
  const entryPosition = {
    x: houseX,
    z: houseZ + (depth / 2 + 3.1) * houseScale,
    rotation: Math.PI
  };
  addCollider(houseX, houseZ, (width + 1.1) * houseScale, (depth + 1.1) * houseScale, 1.2);
  interactables.push({
    id: buildingId,
    interiorKey: buildingId,
    action: "enter",
    name,
    x: entryPosition.x,
    z: entryPosition.z,
    entryPosition,
    radius: 8.0,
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
  const wallHeight = 28;
  const wallY = wallHeight / 2;
  const edge = KINGDOM_EDGE;
  const span = edge * 2;
  const wallThickness = 3.2;
  const gateHalfWidth = 22;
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
  addCollider(CATHEDRAL_CENTER_X, CATHEDRAL_CENTER_Z, 210, 310, 6.0);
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
    dummy.position.set(Math.cos(angle) * horizontal * 11.4, 25.8 + vertical * radial * 9.1, Math.sin(angle) * horizontal * 9.25);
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
    dummy.position.set(dx * 11.55, 25.8 + vertical * 9.15 * radial, dz * 9.45);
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
    character.scale.multiplyScalar(10);
    villager.group.add(character);
    villager.fallbackVisual.scale.setScalar(10);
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

  group.position.y = worldWalkHeight(villagerX, villagerZ);
  villagers.push({
    group,
    fallbackVisual,
    home: new THREE.Vector3(villagerX, worldWalkHeight(villagerX, villagerZ), villagerZ),
    phase: Math.random() * Math.PI * 2,
    radius: 7 + Math.random() * 9,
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

  const GRID_COUNT = 32;
  const CHUNK_SIZE = 8;
  const STEP = 40.0;
  const GRID_START = -((GRID_COUNT - 1) * STEP) / 2;
  const HOUSE_WIDTH = 34.0;
  const HOUSE_DEPTH = 34.5;
  const STORY_HEIGHT = 21.5;
  const protectedColliders = [...colliders];
  let seed = 917331;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const protectedRoads = [
    [[0, -211], [48, -255], [145, -285], [230, -265], [245, -190], [245, 100], [315, 230], [430, 232], [430, 182]],
    [[-12, -220], [-80, -260], [-112, -318], [-155, -345]],
    [[-155, -345], [-155, -370], [-150, -390]],
    [[-150, -390], [-125, -413], [-85, -435], [-34, -455]]
  ];
  const isNearProtectedRoad = (x, z) => protectedRoads.some((path) => {
    for (let i = 0; i < path.length - 1; i += 1) {
      const [x1, z1] = path[i];
      const [x2, z2] = path[i + 1];
      const dx = x2 - x1, dz = z2 - z1;
      const lengthSq = dx * dx + dz * dz || 1;
      const t = THREE.MathUtils.clamp(((x - x1) * dx + (z - z1) * dz) / lengthSq, 0, 1);
      if (Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t)) < 17) return true;
    }
    return false;
  });

  const alleySegmentsPerCell = Math.ceil(STEP / 8);
  const alleySegmentLength = STEP / alleySegmentsPerCell;
  const chunks = new Map();
  let houseCount = 0;
  let twoStoryCount = 0;
  let threeStoryCount = 0;

  // 32 x 32 candidate plots form larger 2–3 storey homes with tight alleys.
  // Steep plots are skipped rather than allowing entire buildings to hover.
  for (let row = 0; row < GRID_COUNT; row += 1) {
    for (let col = 0; col < GRID_COUNT; col += 1) {
      const worldX = GRID_START + col * STEP;
      const worldZ = GRID_START + row * STEP;
      const radius = Math.hypot(worldX, worldZ);
      const inRiftenCore = Math.abs(worldX) < 218 && Math.abs(worldZ) < 210;
      const inWhiterunCore = worldX > 265 && worldX < 595 && worldZ > -160 && worldZ < 215;
      const inWinterholdCore = worldX > -305 && worldX < 208 && worldZ > -585 && worldZ < -310;
      const inOuterForest = radius > 390 && radius < 475;
      if (inRiftenCore || inWhiterunCore || inWinterholdCore || inOuterForest || radius > 535) continue;
      if (isNearProtectedRoad(worldX, worldZ)) continue;
      const riverX = 192 + Math.sin(worldZ * 0.014) * 18 + Math.sin(worldZ * 0.037) * 5;
      if (Math.abs(worldX - riverX) < 12.5) continue;

      const yaw = row % 2 === 0 ? 0 : Math.PI;
      const width = HOUSE_WIDTH + random() * 0.8;
      const depth = HOUSE_DEPTH + random() * 0.7;
      const cornerHeights = [
        terrainHeight(worldX - width / 2, worldZ - depth / 2),
        terrainHeight(worldX + width / 2, worldZ - depth / 2),
        terrainHeight(worldX - width / 2, worldZ + depth / 2),
        terrainHeight(worldX + width / 2, worldZ + depth / 2)
      ];
      const minPlotHeight = Math.min(...cornerHeights);
      const maxPlotHeight = Math.max(...cornerHeights);
      if (maxPlotHeight - minPlotHeight > 3.8) continue;
      const centerGround = terrainHeight(worldX, worldZ);
      const plotGround = centerGround * 0.55 +
        (cornerHeights.reduce((sum, height) => sum + height, 0) / cornerHeights.length) * 0.45;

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
      const entryDistance = depth / 2 + 3.0;
      const frontX = Math.sin(yaw);
      const frontZ = Math.cos(yaw);
      const entryX = worldX + frontX * entryDistance;
      const entryZ = worldZ + frontZ * entryDistance;

      addCollider(worldX, worldZ, width, depth, 0.14);
      const id = "dense-home-" + (++buildingSerial);
      interactables.push({
        id,
        interiorKey: id,
        action: "enter",
        name: shop ? "Casa y comercio del barrio" : "Casa del barrio",
        x: entryX,
        z: entryZ,
        radius: 6.0,
        entryPosition: { x: entryX, z: entryZ, rotation: yaw },
        description: getBuildingDescription("Casa del pueblo"),
        hint: "Presioná E para entrar. Al salir volverás al callejón frente a la puerta."
      });

      const chunkCol = Math.floor(col / CHUNK_SIZE);
      const chunkRow = Math.floor(row / CHUNK_SIZE);
      const key = chunkCol + ":" + chunkRow;
      if (!chunks.has(key)) chunks.set(key, { chunkCol, chunkRow, houses: [] });
      chunks.get(key).houses.push({
        col, row, worldX, worldZ, width, depth, stories, totalHeight, baseY: plotGround,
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
      y: house.baseY - baseY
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
    const alleyCount = ((chunkColumns + 1) * chunkRows + (chunkRows + 1) * chunkColumns) * alleySegmentsPerCell;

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

      setCityInstance(cityFoundation, foundationIndex++, x, y + 0.5, z, width + 1.2, 4.0, depth + 1.2, yaw, "#b8c0bd");
      setCityInstance(cityWall, wallIndex++, x, y + 2.4 + totalHeight / 2, z, width, totalHeight, depth, yaw, house.wallColor);

      if (house.pitched) {
        setCityInstance(cityPitchedRoof, pitchedRoofIndex++, x, y + 2.4 + totalHeight + 4.0, z, width * 0.88, 9.0, depth * 0.88, yaw + Math.PI / 4, house.roofColor);
      } else {
        const roofY = y + 2.4 + totalHeight + 0.55;
        setCityInstance(cityFlatRoof, flatRoofIndex++, x, roofY, z, width + 0.9, 0.85, depth + 0.9, yaw, house.roofColor);
        const railY = roofY + 0.55;
        setCityInstance(cityParapets, parapetIndex++, x + frontX * depth / 2, railY, z + frontZ * depth / 2, width + 0.35, 5.0, 0.42, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x - frontX * depth / 2, railY, z - frontZ * depth / 2, width + 0.35, 5.0, 0.42, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x + rightX * width / 2, railY, z + rightZ * width / 2, 0.42, 5.0, depth + 0.35, yaw, "#d2c5ae");
        setCityInstance(cityParapets, parapetIndex++, x - rightX * width / 2, railY, z - rightZ * width / 2, 0.42, 5.0, depth + 0.35, yaw, "#d2c5ae");
      }

      setCityInstance(cityDoorFrames, doorFrameIndex++, doorX, y + 11.4, doorZ, 9.0, 18.0, 0.9, yaw, "#d8c7a5");
      setCityInstance(cityDoors, doorIndex++, doorX + frontX * 0.05, y + 11.0, doorZ + frontZ * 0.05, 7.4, 16.4, 0.55, yaw, "#68412c");

      for (let floor = 0; floor < house.stories; floor += 1) {
        const windowY = y + 2.4 + floor * STORY_HEIGHT + STORY_HEIGHT * 0.60;
        for (const side of [-1, 1]) {
          const offsetX = side * width * 0.25;
          const wx = x + rightX * offsetX + frontX * facadeDepth;
          const wz = z + rightZ * offsetX + frontZ * facadeDepth;
          setCityInstance(cityWindowFrames, windowIndex, wx, windowY, wz, 7.1, 7.8, 0.8, yaw, "#805338");
          setCityInstance(cityWindows, windowIndex, wx + frontX * 0.07, windowY, wz + frontZ * 0.07, 5.8, 6.5, 0.35, yaw);
          windowIndex += 1;
        }
      }

      for (let floor = 1; floor < house.stories; floor += 1) {
        setCityInstance(cityBands, bandIndex++, doorX, y + 2.4 + floor * STORY_HEIGHT + 0.9, doorZ, width + 0.6, 0.5, 0.45, yaw, "#e8d4b7");
      }

      if (house.balcony) {
        for (let floor = 1; floor < house.stories; floor += 1) {
          const balconyY = y + 2.4 + floor * STORY_HEIGHT + 1.2;
          const balconyX = x + frontX * (depth / 2 + 1.4);
          const balconyZ = z + frontZ * (depth / 2 + 1.4);
          setCityInstance(cityBalconies, balconyIndex++, balconyX, balconyY, balconyZ, width * 0.42, 0.45, 3.4, yaw, "#805335");
          setCityInstance(cityBalconies, balconyIndex++, balconyX + frontX * 1.65, balconyY + 2.0, balconyZ + frontZ * 1.65, width * 0.42, 3.2, 0.4, yaw, "#bd8b5d");
        }
      }

      if (house.waterTank) {
        setCityInstance(cityTanks, tankIndex++, x + rightX * width * 0.24, y + 2.4 + totalHeight + 6.15, z - frontZ * depth * 0.18, 3.0, 4.2, 3.0, yaw, "#5b7771");
      }
      if (house.roofShed) {
        setCityInstance(citySheds, shedIndex++, x - rightX * width * 0.22, y + 2.4 + totalHeight + 3.7, z - frontZ * depth * 0.2, width * 0.3, 5.5, depth * 0.3, yaw, "#c0a785");
      }
      if (house.shop) {
        setCityInstance(cityAwnings, awningIndex++, doorX + frontX * 0.8, y + 20.0, doorZ + frontZ * 0.8, width * 0.82, 1.8, 4.0, yaw, house.awningColor);
      }
    }

    let alleyIndex = 0;
    const firstLocalX = GRID_START + minCol * STEP - centerX;
    const firstLocalZ = GRID_START + minRow * STEP - centerZ;
    // Paving is split into individual street cells so it follows slopes instead
    // of floating over valleys or cutting through hills with one long flat box.
    for (let lane = 0; lane <= chunkColumns; lane += 1) {
      const localX = firstLocalX + (lane - 0.5) * STEP;
      const worldX = centerX + localX;
      for (let segment = 0; segment < chunkRows * alleySegmentsPerCell; segment += 1) {
        const localZ = GRID_START + (minRow + (segment + 0.5) / alleySegmentsPerCell) * STEP - centerZ;
        const worldZ = centerZ + localZ;
        const y = terrainHeight(worldX, worldZ) - baseY + 0.08;
        setCityInstance(cityAlleys, alleyIndex++, localX, y, localZ, 3.4, 0.16, alleySegmentLength + 0.45, 0, "#92795c");
      }
    }
    for (let lane = 0; lane <= chunkRows; lane += 1) {
      const localZ = firstLocalZ + (lane - 0.5) * STEP;
      const worldZ = centerZ + localZ;
      for (let segment = 0; segment < chunkColumns * alleySegmentsPerCell; segment += 1) {
        const localX = GRID_START + (minCol + (segment + 0.5) / alleySegmentsPerCell) * STEP - centerX;
        const worldX = centerX + localX;
        const y = terrainHeight(worldX, worldZ) - baseY + 0.08;
        setCityInstance(cityAlleys, alleyIndex++, localX, y, localZ, alleySegmentLength + 0.45, 0.16, 3.4, 0, "#92795c");
      }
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
  const worldScale = Math.max(Math.abs(world.scale.x), 0.0001);
  const cameraX = camera.position.x / worldScale;
  const cameraZ = camera.position.z / worldScale;
  for (const district of cityNeighborhoods) {
    district.group.visible = Math.hypot(cameraX - district.x, cameraZ - district.z) < 520;
  }
}

function createRiftenBatch(offsetY = 0) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  const groups = new Map();
  const add = (geometry, mat, x, y, z, sx, sy, sz, yaw = 0, pitch = 0, tint = "#ffffff") => {
    const key = geometry.uuid + ":" + mat.uuid;
    if (!groups.has(key)) groups.set(key, { geometry, material: mat, items: [] });
    groups.get(key).items.push({ x, y, z, sx, sy, sz, yaw, pitch, tint });
  };
  return {
    offsetY,
    box(x, y, z, sx, sy, sz, mat, tint = "#ffffff", yaw = 0, pitch = 0) {
      add(box, mat, x, y + offsetY, z, sx, sy, sz, yaw, pitch, tint);
    },
    cylinder(x, y, z, sx, sy, sz, mat, tint = "#ffffff", yaw = 0) {
      add(cylinder, mat, x, y + offsetY, z, sx, sy, sz, yaw, 0, tint);
    },
    flush(parent) {
      const dummy = new THREE.Object3D();
      for (const group of groups.values()) {
        const mesh = new THREE.InstancedMesh(group.geometry, group.material, group.items.length);
        mesh.frustumCulled = true;
        group.items.forEach((item, index) => {
          dummy.position.set(item.x, item.y, item.z);
          dummy.rotation.set(0, item.yaw, item.pitch);
          dummy.scale.set(item.sx, item.sy, item.sz);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
          mesh.setColorAt(index, new THREE.Color(item.tint));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        parent.add(mesh);
      }
    }
  };
}
function addRiftenBuilding(batch, data) {
  const {
    name, x, z, width, depth, height = 6.2, yaw = 0,
    waterside = false, stone = false, keep = false, roofTint = "#77756d"
  } = data;
  // La escala global del mundo es 0.1: estas medidas dejan puertas humanas,
  // paredes de 4–6 m y huellas de 4–7 m, sin aplastar las construcciones.
  const scaleXZ = data.scaleXZ ?? (keep ? 2.85 : 2.65);
  const scaleY = data.scaleY ?? (keep ? 6.8 : 6.0);
  const timber = stone ? mats.stone : mats.wood;
  const timberLight = stone ? mats.stoneLight : mats.woodLight;
  const wallTint = stone ? "#b4b5a9" : (data.wallTint || "#8b6748");
  const baseY = data.baseY ?? (waterside ? terrainHeight(x, z) + 0.22 : terrainHeight(x, z));
  const roofRise = keep ? 4.8 : (height > 8 ? 4.0 : 3.25);
  // Calculate the slope after applying the separate horizontal and vertical scales.
  const roofAngle = Math.atan2(roofRise * scaleY, width * 0.5 * scaleXZ);
  const roofLength = Math.hypot(width * 0.5, (roofRise * scaleY) / scaleXZ);
  const front = (lx, lz) => ({
    x: x + (lx * scaleXZ) * Math.cos(yaw) + (lz * scaleXZ) * Math.sin(yaw),
    z: z - (lx * scaleXZ) * Math.sin(yaw) + (lz * scaleXZ) * Math.cos(yaw)
  });
  const offsetY = batch.offsetY || 0;
  const addLocal = (lx, ly, lz, sx, sy, sz, mat, tint = "#ffffff", extraPitch = 0) => {
    const p = front(lx, lz);
    batch.box(p.x, baseY + ly * scaleY - offsetY, p.z, sx * scaleXZ, sy * scaleY, sz * scaleXZ, mat, tint, yaw, extraPitch);
  };
  // Las puertas mantienen proporciones humanas pese a la escala reducida del mapa.
  const addDoorLocal = (lx, ly, lz, sx, sy, sz, mat, tint = "#ffffff") => {
    const p = front(lx, lz);
    batch.box(p.x, baseY + ly * 7.2 - offsetY, p.z, sx * (keep ? 6.0 : 5.2), sy * 7.2, sz * scaleXZ, mat, tint, yaw);
  };

  // Every building now rests on a continuous stone foundation; old canal-side
  // stilts and raised decks are intentionally no longer generated.
  addLocal(0, 0.38, 0, width + 1.0, 0.76, depth + 1.0, mats.stone, "#716f66");

  addLocal(0, 0.55 + height * 0.5, 0, width, height, depth, timber, wallTint);
  const logRows = Math.max(5, Math.floor(height / 0.78));
  for (let row = 0; row <= logRows; row += 1) {
    const y = 0.95 + row * (height / (logRows + 0.5));
    const courseTint = row % 2 === 0 ? "#ffffff" : "#d4c5ae";
    addLocal(0, y, depth * 0.5 + 0.08, width + 0.28, 0.24, 0.28, timberLight, courseTint);
    addLocal(0, y, -depth * 0.5 - 0.08, width + 0.28, 0.24, 0.28, timberLight, courseTint);
    addLocal(width * 0.5 + 0.08, y, 0, 0.28, 0.24, depth + 0.28, timberLight, courseTint);
    addLocal(-width * 0.5 - 0.08, y, 0, 0.28, 0.24, depth + 0.28, timberLight, courseTint);
  }

  for (const lx of [-width * 0.47, width * 0.47]) {
    for (const lz of [-depth * 0.47, depth * 0.47]) {
      addLocal(lx, 0.55 + height * 0.5, lz, 0.42, height + 0.25, 0.42, mats.woodLight, "#68472e");
    }
  }

  const doorY = 1.3;
  addDoorLocal(0, doorY, depth * 0.5 + 0.22, 1.45, 2.5, 0.24, mats.dark, "#302820");
  addDoorLocal(0, doorY, depth * 0.5 + 0.37, 1.05, 2.3, 0.16, mats.woodLight, "#68442b");
  addLocal(0, 3.2, depth * 0.5 + 0.48, 1.8, 0.24, 0.18, mats.woodLight, "#3a2b20");
  addLocal(0.36, 1.7, depth * 0.5 + 0.49, 0.09, 0.09, 0.08, mats.plasterGold, "#d3ae69");

  const windowRows = height > 7.5 ? [3.05, 6.35] : [3.0];
  for (const wy of windowRows) {
    for (const lx of [-width * 0.27, width * 0.27]) {
      addLocal(lx, wy, depth * 0.5 + 0.28, 1.55, 1.58, 0.18, mats.woodLight, "#3a2b20");
      addLocal(lx, wy, depth * 0.5 + 0.4, 1.17, 1.2, 0.08, mats.dark, "#263436");
      addLocal(lx, wy, depth * 0.5 + 0.46, 0.12, 1.42, 0.08, mats.woodLight, "#a47b4d");
      addLocal(lx, wy, depth * 0.5 + 0.46, 1.38, 0.12, 0.08, mats.woodLight, "#a47b4d");
    }
  }

  addLocal(0, 0.34, depth * 0.5 + 1.55, width * 0.62, 0.3, 2.65, mats.wood, "#61462f");
  for (const lx of [-width * 0.27, width * 0.27]) {
    addLocal(lx, 0.95, depth * 0.5 + 2.5, 0.28, 1.35, 0.28, mats.woodLight, "#60432b");
  }
  addLocal(0, 1.6, depth * 0.5 + 2.5, width * 0.62, 0.24, 0.25, mats.woodLight, "#694a30");
  for (let step = 0; step < 3; step += 1) {
    addLocal(0, 0.12 + step * 0.12, depth * 0.5 + 3.1 + step * 0.72, width * 0.34, 0.22, 0.72, mats.stoneLight, "#89877a");
  }

  const eaveY = 0.55 + height + 0.15;
  addLocal(-width * 0.25, eaveY + roofRise * 0.5, 0, roofLength + 0.55, 0.42, depth + 1.6, mats.roof, roofTint, roofAngle);
  addLocal(width * 0.25, eaveY + roofRise * 0.5, 0, roofLength + 0.55, 0.42, depth + 1.6, mats.roof, roofTint, -roofAngle);
  addLocal(0, eaveY + roofRise + 0.15, 0, 0.34, 0.38, depth + 1.75, mats.wood, "#41372c");
  addLocal(width * 0.31, eaveY + roofRise * 0.15, -depth * 0.2, 1.45, 2.35, 1.5, mats.stone, "#666b66");
  addLocal(width * 0.31, eaveY + roofRise + 1.2, -depth * 0.2, 1.8, 0.24, 1.8, mats.stoneLight, "#898c83");

  if (keep) {
    for (const lx of [-width * 0.42, width * 0.42]) {
      for (const lz of [-depth * 0.42, depth * 0.42]) {
        addLocal(lx, height + 2.4, lz, 7.0, height * 0.82, 7.0, mats.stone, "#898b83");
        addLocal(lx, height + 2.4 + height * 0.42, lz, 7.5, 0.6, 7.5, mats.stoneLight, "#b6b4a5");
        addLocal(lx, height + 7.0 + height * 0.42, lz, 8.0, 4.8, 8.0, mats.roof, "#514b43", 0.0);
      }
    }
    addLocal(0, height + 2.0, -depth * 0.12, width * 0.65, 2.4, depth * 0.42, mats.wood, "#4b4034");
  }

  const entry = front(0, depth * 0.5 + 4.6);
  const scaledWidth = width * scaleXZ;
  const scaledDepth = depth * scaleXZ;
  const halfX = Math.abs(Math.cos(yaw)) * (scaledWidth + 1.5) / 2 + Math.abs(Math.sin(yaw)) * (scaledDepth + 1.5) / 2;
  const halfZ = Math.abs(Math.sin(yaw)) * (scaledWidth + 1.5) / 2 + Math.abs(Math.cos(yaw)) * (scaledDepth + 1.5) / 2;
  addCollider(x, z, halfX * 2, halfZ * 2, 0.65);
  const id = "riften-" + (++buildingSerial);
  interactables.push({
    id, interiorKey: id, action: "enter", name,
    x: entry.x, z: entry.z, radius: 8.0,
    entryPosition: { x: entry.x, z: entry.z, rotation: yaw },
    description: data.description || name + ". Una construcción de madera y piedra del barrio antiguo, entre callejones, plazas y talleres.",
    hint: "Presioná E para entrar. Al salir volverás a la pasarela de entrada."
  });
}
function addRiftenMarket(batch, landmarkGroup) {
  const cx = -111, cz = -18;
  const plaza = new THREE.Mesh(
    new THREE.CircleGeometry(20, 32),
    new THREE.MeshStandardMaterial({ color: "#817a68", roughness: 1 })
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(cx, 0.17, cz);
  landmarkGroup.add(plaza);

  const wellOuter = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, 1.25, 12), mats.stone);
  wellOuter.position.set(cx, 0.82, cz);
  landmarkGroup.add(wellOuter);
  const wellLip = new THREE.Mesh(new THREE.CylinderGeometry(2.65, 2.65, 0.22, 12), mats.stoneLight);
  wellLip.position.set(cx, 1.52, cz);
  landmarkGroup.add(wellLip);
  const wellWater = new THREE.Mesh(new THREE.CircleGeometry(2.15, 12), new THREE.MeshBasicMaterial({ color: "#253b3c" }));
  wellWater.rotation.x = -Math.PI / 2;
  wellWater.position.set(cx, 1.49, cz);
  landmarkGroup.add(wellWater);

  const stalls = [
    [-126, -4, -0.2], [-96, -4, 0.25], [-111, -34, Math.PI / 2],
    [-111, -1, Math.PI / 2], [-127, -31, -0.35]
  ];
  for (const [sx, sz, yaw] of stalls) {
    const local = (lx, ly, lz, w, h, d, mat, tint = "#ffffff", pitch = 0) => {
      const wx = sx + lx * Math.cos(yaw) + lz * Math.sin(yaw);
      const wz = sz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
      batch.box(wx, ly, wz, w, h, d, mat, tint, yaw, pitch);
    };
    for (const lx of [-2.8, 2.8]) for (const lz of [-1.9, 1.9]) {
      local(lx, 2.25, lz, 0.3, 4.5, 0.3, mats.woodLight, "#60432a");
    }
    local(0, 1.15, 2.15, 6.0, 1.25, 0.75, mats.wood, "#765334");
    local(0, 4.55, 0, 6.7, 0.35, 4.9, mats.roof, "#665d50", 0.0);
    local(-1.65, 4.0, 0, 3.5, 0.28, 5.0, mats.roof, "#5c5448", 0.48);
    local(1.65, 4.0, 0, 3.5, 0.28, 5.0, mats.roof, "#5c5448", -0.48);
    local(0, 1.95, 2.62, 6.2, 0.22, 0.16, mats.woodLight, "#c19a62");
    for (let c = 0; c < 3; c += 1) {
      local(-1.7 + c * 1.7, 1.95, 2.2, 0.85, 0.8, 0.8, mats.woodLight, ["#9a6041", "#7c8b52", "#b58b48"][c]);
    }
  }
  for (let i = 0; i < 10; i += 1) {
    const angle = (Math.PI * 2 * i) / 10;
    const x = cx + Math.cos(angle) * 20.8;
    const z = cz + Math.sin(angle) * 20.8;
    batch.cylinder(x, 0.35, z, 0.18, 0.7, 0.18, mats.iron, "#6e6a5f");
  }
}

function addWhiterunEnvironment() {
  const batch = createRiftenBatch();
  const details = new THREE.Group();
  const wall = mats.stone;
  const wallLight = mats.stoneLight;

  // Defensive ring around the terraces. Every short section sits on its own
  // terrain sample, preventing long flat walls from floating over the slopes.
  for (const [x, z, w, d] of [
    [280, 32, 5, 330], [580, 32, 5, 330], [430, -132, 305, 5],
    [330, 195, 105, 5], [530, 195, 105, 5]
  ]) {
    const alongZ = d > w;
    const length = alongZ ? d : w;
    const count = Math.ceil(length / 12);
    const step = length / count;
    for (let i = 0; i < count; i += 1) {
      const cx = alongZ ? x : x - w / 2 + (i + 0.5) * step;
      const cz = alongZ ? z - d / 2 + (i + 0.5) * step : z;
      const segmentWidth = alongZ ? w : step + 0.2;
      const segmentDepth = alongZ ? step + 0.2 : d;
      const groundY = terrainHeight(cx, cz);
      batch.box(cx, groundY + 4.1, cz, segmentWidth, 8.2, segmentDepth, wall, "#77776c");
      addCollider(cx, cz, segmentWidth, segmentDepth, 0.6);
    }
  }
  for (const x of [378, 482]) {
    const gateGround = terrainHeight(x, 195);
    batch.box(x, gateGround + 6.0, 195, 12, 12, 12, wallLight, "#9a988a");
    batch.box(x, gateGround + 12.8, 195, 13.5, 1.0, 13.5, wall, "#5f625c");
    batch.box(x, gateGround + 16.2, 195, 8.0, 6.0, 8.0, mats.roof, "#554f45");
  }
  batch.box(430, terrainHeight(430, 195) + 9.4, 195, 92, 1.2, 8, wall, "#64675f");
  for (const x of [286, 574]) {
    for (let z = -118; z <= 180; z += 18) {
      batch.box(x, terrainHeight(x, z) + 8.7, z, 1.2, 1.1, 2.0, wallLight, "#a39e8d");
    }
  }

  // Broad cobbled lanes, stairs and retaining walls tie the three levels together.
  const road = (x1, z1, x2, z2, width) => {
    const dx = x2 - x1, dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const segments = Math.max(1, Math.ceil(length / 7));
    for (let i = 0; i < segments; i += 1) {
      const t = (i + 0.5) / segments;
      const x = THREE.MathUtils.lerp(x1, x2, t);
      const z = THREE.MathUtils.lerp(z1, z2, t);
      batch.box(x, terrainHeight(x, z) + 0.15, z, width, 0.24, length / segments + 0.35, mats.path, "#8a806b", Math.atan2(dx, dz));
    }
  };
  road(430, 182, 430, 52, 8.2);
  road(430, 52, 411, -22, 5.0);
  road(430, 52, 449, -22, 5.0);
  road(411, -22, 430, -70, 5.0);
  road(449, -22, 430, -70, 5.0);
  road(315, 130, 540, 130, 5.2);
  road(322, 28, 542, 28, 5.0);
  road(350, -80, 510, -80, 5.4);

  // Retaining walls along the central stair corridor follow each terrace level.
  for (const side of [-1, 1]) {
    for (let z = -57; z < 47; z += 8) {
      const x = 430 + side * 7.0;
      const groundY = terrainHeight(x, z + 4);
      batch.box(x, groundY + 4.0, z + 4, 2.2, 8.0, 8.3, wall, "#73756d");
    }
  }

  // Plains District: gate, market square, smith, inn, merchants and Breezehome.
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(19, 28), new THREE.MeshStandardMaterial({ color: "#958a73", roughness: 1 }));
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(430, terrainHeight(430, 128) + 0.22, 128);
  details.add(plaza);

  const stalls = [[395, 129], [422, 105], [454, 129], [481, 105]];
  for (const [x, z] of stalls) {
    for (const dx of [-2.0, 2.0]) for (const dz of [-1.8, 1.8]) {
      batch.box(x + dx, terrainHeight(x, z) + 2.5, z + dz, 0.25, 5.0, 0.25, mats.woodLight, "#67482f");
    }
    batch.box(x, terrainHeight(x, z) + 4.8, z, 5.2, 0.34, 5.0, mats.roof, "#57554c");
    batch.box(x, terrainHeight(x, z) + 1.25, z + 2.0, 5.0, 1.1, 0.7, mats.wood, "#725133");
  }
  for (let i = 0; i < 8; i += 1) {
    const angle = i * Math.PI / 4;
    batch.cylinder(430 + Math.cos(angle) * 20, terrainHeight(430, 128) + 0.45, 128 + Math.sin(angle) * 20, 0.14, 0.9, 0.14, mats.iron, "#67645a");
  }

  const plains = [
    { name: "Warmaiden's — Herrería", x: 348, z: 148, width: 18, depth: 15, height: 7.0, wallTint: "#8b6d4b" },
    { name: "Breezehome", x: 510, z: 145, width: 15, depth: 13, height: 6.0, wallTint: "#96734f" },
    { name: "La Yegua Abanderada", x: 520, z: 91, width: 21, depth: 18, height: 8.6, wallTint: "#77563d" },
    { name: "Comercios de la Llanura", x: 350, z: 91, width: 17, depth: 14, height: 7.0, wallTint: "#99744d" },
    { name: "Caldero de Arcadia", x: 390, z: 72, width: 13, depth: 12, height: 6.0, wallTint: "#8b7152" },
    { name: "Cazador Ebrio", x: 475, z: 65, width: 15, depth: 13, height: 6.4, wallTint: "#7d6046" }
  ];
  for (const b of plains) addRiftenBuilding(batch, b);

  // Wind District: Gildergreen, Temple of Kynareth, Jorrvaskr and clan houses.
  const wind = [
    { name: "Templo de Kynareth", x: 390, z: 2, width: 25, depth: 19, height: 9.0, stone: true },
    { name: "Jorrvaskr — Salón de los Compañeros", x: 488, z: 8, width: 28, depth: 19, height: 8.0, wallTint: "#765337" },
    { name: "Casa de los Manto Gris", x: 350, z: -22, width: 16, depth: 14, height: 6.8 },
    { name: "Casa de los Clan Batalla Nacida", x: 530, z: -25, width: 17, depth: 14, height: 7.0 },
    { name: "Salón de los Muertos", x: 348, z: 30, width: 15, depth: 17, height: 6.5, stone: true },
    { name: "Casa de Heimskr", x: 520, z: 37, width: 12, depth: 11, height: 5.8 }
  ];
  for (const b of wind) addRiftenBuilding(batch, b);

  // Ancient Gildergreen and pool, deliberately kept separate from the player path.
  const treeTrunk = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 2.0, 13, 9), mats.woodLight);
  treeTrunk.position.set(430, terrainHeight(430, 2) + 7.0, 2);
  details.add(treeTrunk);
  addCircularCollider(430, 2, 4.2);
  const crown = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1.0, 1),
    new THREE.MeshStandardMaterial({ color: "#ffffff", flatShading: true, roughness: 1 }),
    28
  );
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 28; i += 1) {
    const a = i * 2.399;
    const radius = 2.5 + (i % 7) * 0.8;
    dummy.position.set(430 + Math.cos(a) * radius, terrainHeight(430, 2) + 12.0 + (i % 5) * 1.2, 2 + Math.sin(a) * radius);
    const scale = 2.1 + (i % 3) * 0.6;
    dummy.scale.set(scale * 1.25, scale, scale);
    dummy.rotation.set(a * 0.4, a, a * 0.2);
    dummy.updateMatrix();
    crown.setMatrixAt(i, dummy.matrix);
    crown.setColorAt(i, new THREE.Color(["#8caa56", "#a9b76a", "#6e8c45", "#c2b36c"][i % 4]));
  }
  crown.instanceMatrix.needsUpdate = true;
  if (crown.instanceColor) crown.instanceColor.needsUpdate = true;
  crown.computeBoundingSphere();
  details.add(crown);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(8.5, 24), mats.water);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(430, terrainHeight(430, 2) + 0.08, 2);
  details.add(pool);

  // Skyforge on the rock behind Jorrvaskr; this is a landmark, not a heavy light source.
  batch.box(500, terrainHeight(500, -34) + 3, -34, 18, 6, 14, wall, "#737970");
  batch.box(500, terrainHeight(500, -34) + 6.5, -34, 12, 1.0, 10, wallLight, "#b1a58d");
  batch.cylinder(500, terrainHeight(500, -34) + 8.8, -34, 2.3, 3.8, 2.3, mats.iron, "#555b58");

  // Cloud District and Dragonsreach dominate the uppermost tier.
  const keepY = terrainHeight(430, -92);
  batch.box(430, keepY + 0.5, -92, 88, 1, 74, wall, "#686f70");
  for (const x of [395, 465]) {
    batch.box(x, keepY + 9, -92, 12, 18, 12, wallLight, "#9a978b");
    batch.box(x, keepY + 19, -92, 15, 2, 15, wall, "#585c58");
    batch.box(x, keepY + 24, -92, 10, 8, 10, mats.roof, "#4b4d49");
  }
  addRiftenBuilding(batch, {
    name: "Cuenca del Dragón — Palacio del Jarl", x: 430, z: -93, width: 52, depth: 40,
    height: 13, stone: true, keep: true, baseY: keepY,
    description: "El palacio del distrito más alto: salón del trono, consejo del Jarl y vistas a toda Carrera Blanca."
  });

  // Stone stairways between tiers are visible, broad, and collision-free.
  for (const [x, z, y, count] of [[430, 78, 1.2, 12], [430, -40, 12.0, 10]]) {
    for (let i = 0; i < count; i += 1) {
      const stepZ = z - i * 3.2;
      const stepY = terrainHeight(x, stepZ) + 0.18;
      batch.box(x, stepY, stepZ, 10, 0.32, 2.8, wallLight, "#999487");
    }
  }

  // Gate and walls are in the same instanced batches as the architecture.
  batch.flush(details);
  mergeStaticMeshes(details);
  world.add(details);

  const people = [
    [350, 130, "#a46c48", "Adrianne, herrera", "Trabaja junto a la entrada y mantiene la forja encendida."],
    [432, 119, "#b28a55", "Belethor, mercader", "Compra y vende mercancías de todo Skyrim."],
    [520, 81, "#8e6848", "Dueña de la posada", "Conoce los rumores que llegan desde los caminos."],
    [392, 6, "#71844f", "Danica, sacerdotisa", "Cuida el árbol sagrado y atiende a los heridos."],
    [490, 3, "#62738b", "Eorlund, maestro herrero", "Trabaja el acero nórdico en la Forja del Cielo."],
    [430, -75, "#b37c4e", "Guardia de Cuenca del Dragón", "Vigila la subida hacia el palacio del Jarl."]
  ];
  for (const [x, z, color, name, message] of people) addVillager(x / SETTLEMENT_SPREAD, z / SETTLEMENT_SPREAD, color, name, message);
}

function addWinterholdEnvironment() {
  const batch = createRiftenBatch();
  const cliffs = new THREE.Group();
  const iceWater = new THREE.MeshStandardMaterial({ color: "#526c78", roughness: 0.24, metalness: 0.08 });
  const darkRock = mats.stone;
  const snowStone = mats.stoneLight;
  // Declarar el puente antes de usar sus coordenadas en las paredes de la garganta.
  const bridgeStart = -34;
  const bridgeEnd = 78;
  const bridgeZ = -455;

  // Cold northern sea beneath the broken coastline and college island.
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(440, 370), iceWater);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(-10, -10.5, -477);
  cliffs.add(sea);
  const seaFar = new THREE.Mesh(new THREE.PlaneGeometry(900, 420), iceWater);
  seaFar.rotation.x = -Math.PI / 2;
  seaFar.position.set(-80, -13.0, -690);
  cliffs.add(seaFar);

  // The town clings to the high western shelf, with broken stone retaining walls.
  for (let x = -285; x <= -30; x += 22) {
    const top = terrainHeight(x, -356);
    const height = 28 + (Math.sin(x * 0.09) + 1) * 5.5;
    batch.box(x, top - height * 0.5, -357, 24, height, 9, darkRock, x % 2 ? "#686d6c" : "#858982");
    batch.box(x, top + 0.35, -351, 20, 1.1, 6.5, snowStone, "#c3c9c5");
    batch.box(x + 2, top + 1.0, -351, 5, 1.0, 5, snowStone, "#d4d9d5");
  }

  // Ruined lower quarter: empty foundations and collapsed wall fragments.
  for (let i = 0; i < 18; i += 1) {
    const x = -247 + (i % 6) * 37;
    const z = -386 - Math.floor(i / 6) * 43;
    const h = 1.2 + (i % 4) * 0.65;
    batch.box(x, terrainHeight(x, z) + h * 0.5, z, 8 + (i % 3), h, 2.1, darkRock, "#777971", (i % 4) * 0.18);
  }
  const winterHomes = [
    { name: "Posada del Hogar Helado", x: -196, z: -398, width: 18, depth: 15, height: 7.8, wallTint: "#7c6148" },
    { name: "Casa del Jarl de Hibernalia", x: -93, z: -398, width: 16, depth: 14, height: 7.0, stone: true },
    { name: "Casa del Barquero", x: -222, z: -474, width: 13, depth: 12, height: 5.8 },
    { name: "Casa de la Curandera", x: -140, z: -494, width: 14, depth: 12, height: 6.0 },
    { name: "Almacén de la Costa", x: -73, z: -395, width: 13, depth: 11, height: 5.6 }
  ];
  for (const b of winterHomes) addRiftenBuilding(batch, b);

  // Gorge walls flank the bridge instead of sealing its two entrances.
  for (let x = -48; x <= 88; x += 24) {
    for (const side of [-1, 1]) {
      const z = bridgeZ + side * 13.5;
      const top = terrainHeight(x, z) + (side > 0 ? 5 : 1);
      const height = top + 18;
      batch.box(x, (top - 18) * 0.5, z, 25, height, 13.0, darkRock, side > 0 ? "#727b7d" : "#626d70", 0, side * 0.025);
      batch.box(x, top + 0.35, z, 25.5, 1.1, 13.5, snowStone, "#b8c2c1");
      addCollider(x, z, 25.5, 13.5, 0.1);
    }
  }
  // Rocky gap and a long stone bridge from the ruined town to the College.
  for (let x = bridgeStart; x <= bridgeEnd; x += 2.0) {
    const t = (x - bridgeStart) / (bridgeEnd - bridgeStart);
    const y = THREE.MathUtils.lerp(16, 23, t);
    batch.box(x, y, bridgeZ, 2.15, 0.55, 8.2, snowStone, x % 4 ? "#aeb7b8" : "#cbd1ce");
  }
  for (let side = -1; side <= 1; side += 2) {
    for (let x = bridgeStart + 2; x <= bridgeEnd - 2; x += 7) {
      const t = (x - bridgeStart) / (bridgeEnd - bridgeStart);
      const y = THREE.MathUtils.lerp(16, 23, t);
      batch.box(x, y + 1.25, bridgeZ + side * 4.1, 0.5, 2.4, 0.5, darkRock, "#777d7e");
    }
    for (let x = bridgeStart; x <= bridgeEnd; x += 14) {
      const t = (x - bridgeStart) / (bridgeEnd - bridgeStart);
      const y = THREE.MathUtils.lerp(16, 23, t);
      batch.box(x, y + 2.35, bridgeZ + side * 4.1, 5.3, 0.28, 0.32, snowStone, "#aab6b9");
    }
  }
  for (const x of [-30, 74]) {
    batch.box(x, 14, bridgeZ, 3.4, 6.0, 9.2, darkRock, "#666d6f");
  }

  // College gate and circular courtyard.
  const collegeCourt = new THREE.Mesh(new THREE.CircleGeometry(19, 28), new THREE.MeshStandardMaterial({ color: "#777e7d", roughness: 1 }));
  collegeCourt.rotation.x = -Math.PI / 2;
  collegeCourt.position.set(120, terrainHeight(120, -455) + 0.24, -455);
  cliffs.add(collegeCourt);
  batch.box(76, 26.0, -455, 5, 13, 12, snowStone, "#989f9d");
  batch.box(78, 33.0, -455, 9, 1.0, 15, darkRock, "#4e5556");
  batch.box(78, 37.0, -455, 5.0, 7.0, 5.0, mats.roof, "#4e5556");
  batch.box(80, 26.0, -455, 2.0, 10, 2.0, mats.plasterGold, "#bd9b53");

  const collegeBuildings = [
    { name: "Salón de los Elementos", x: 128, z: -491, width: 26, depth: 21, height: 13, stone: true, baseY: 23 },
    { name: "Salón del Logro", x: 84, z: -423, width: 18, depth: 15, height: 9, stone: true, baseY: 23 },
    { name: "Salón del Aliento", x: 165, z: -423, width: 18, depth: 15, height: 9, stone: true, baseY: 23 },
    { name: "Arcanaeum", x: 178, z: -487, width: 17, depth: 15, height: 10, stone: true, baseY: 23 },
    { name: "Cuartos del Archimago", x: 63, z: -496, width: 16, depth: 14, height: 9, stone: true, baseY: 23 }
  ];
  for (const b of collegeBuildings) addRiftenBuilding(batch, b);

  // Tall circular towers distinguish the College from the timber town below.
  for (const [x, z, radius, height] of [[66, -470, 7, 25], [183, -455, 8, 30], [126, -526, 9, 34]]) {
    batch.cylinder(x, 23 + height * 0.5, z, radius, height, radius, darkRock, "#777e7d");
    batch.cylinder(x, 23 + height + 0.5, z, radius + 1.2, 1.0, radius + 1.2, snowStone, "#aeb8b8");
    batch.cylinder(x, 23 + height + 4.0, z, radius * 0.76, 6.0, radius * 0.76, mats.roof, "#4b5153");
    batch.box(x, 23 + height * 0.52, z + radius + 0.3, 1.8, 5.0, 0.25, mats.dark, "#202e35");
  }
  // College walls and outer cliff rocks, all batched or instanced.
  batch.box(120, 24.5, -519, 114, 3.0, 2.2, darkRock, "#636b6b");
  batch.box(120, 24.5, -391, 114, 3.0, 2.2, darkRock, "#636b6b");
  batch.box(59, 24.5, -455, 2.2, 3.0, 132, darkRock, "#636b6b");
  batch.box(181, 24.5, -455, 2.2, 3.0, 132, darkRock, "#636b6b");

  // Ice shelves, dark stone spurs and sparse snow-covered pines.
  const iceRock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: "#ffffff", flatShading: true, roughness: 1 }), 76);
  const rockDummy = new THREE.Object3D();
  for (let i = 0; i < 76; i += 1) {
    const angle = i * 2.399;
    const radius = 170 + (i % 8) * 12;
    const x = -70 + Math.cos(angle) * radius;
    const z = -470 + Math.sin(angle) * radius;
    rockDummy.position.set(x, terrainHeight(x, z) + 3.0, z);
    const scale = 3.0 + (i % 4) * 1.2;
    rockDummy.scale.set(scale * 1.3, scale, scale);
    rockDummy.rotation.set(i * 0.17, angle, i * 0.11);
    rockDummy.updateMatrix();
    iceRock.setMatrixAt(i, rockDummy.matrix);
    iceRock.setColorAt(i, new THREE.Color(["#6c7778", "#909998", "#c3ccca", "#778388"][i % 4]));
  }
  iceRock.instanceMatrix.needsUpdate = true;
  if (iceRock.instanceColor) iceRock.instanceColor.needsUpdate = true;
  iceRock.computeBoundingSphere();
  cliffs.add(iceRock);

  batch.flush(cliffs);
  mergeStaticMeshes(cliffs);
  world.add(cliffs);

  const people = [
    [-195, -386, "#a16b53", "Posadera de Hibernalia", "La posada sobrevive entre las ruinas y los vientos del norte."],
    [-91, -375, "#677b89", "Jarl de Hibernalia", "Su autoridad apenas alcanza a los habitantes que quedaron."],
    [-143, -478, "#7d9caa", "Pescador del hielo", "Conoce las corrientes y las grietas del mar."],
    [86, -430, "#a2b3bd", "Faralda, maestra de Destrucción", "Custodia la entrada a la universidad de magia."],
    [130, -487, "#778ca7", "Mirabelle, maestra del Colegio", "Coordina a los estudiantes y profesores."],
    [178, -481, "#b1a47c", "Urag gro-Shub, bibliotecario", "Protege los tomos y secretos del Arcanaeum."]
  ];
  for (const [x, z, color, name, message] of people) addVillager(x / SETTLEMENT_SPREAD, z / SETTLEMENT_SPREAD, color, name, message);
}

function addNordicRoadNetwork() {
  const batch = createRiftenBatch();
  const paths = [
    [[0, -211], [48, -255], [145, -285], [230, -265], [245, -190], [245, 100], [315, 230], [430, 232], [430, 182]],
    [[-12, -220], [-80, -260], [-112, -318], [-155, -345]],
    [[-155, -345], [-155, -370], [-150, -390]],
    [[-150, -390], [-125, -413], [-85, -435], [-34, -455]]
  ];
  const roadMats = [mats.path, mats.stone, mats.path, mats.stone];
  for (let p = 0; p < paths.length; p += 1) {
    const points = paths[p];
    for (let i = 0; i < points.length - 1; i += 1) {
      const [x1, z1] = points[i], [x2, z2] = points[i + 1];
      const dx = x2 - x1, dz = z2 - z1, length = Math.hypot(dx, dz);
      const steps = Math.max(1, Math.ceil(length / 8));
      for (let step = 0; step < steps; step += 1) {
        const t = (step + 0.5) / steps;
        const x = THREE.MathUtils.lerp(x1, x2, t);
        const z = THREE.MathUtils.lerp(z1, z2, t);
        const y = worldWalkHeight(x, z) + 0.12;
        batch.box(x, y, z, p === 1 ? 3.7 : 4.5, 0.2, length / steps + 0.4, roadMats[p], p === 1 ? "#887f6d" : "#8e8068", Math.atan2(dx, dz));
      }
    }
  }
  batch.flush(world);
}

function addRiftenEnvironment() {
  const batch = createRiftenBatch(RIFTEN_BASELINE);
  const landmarkGroup = new THREE.Group();
  landmarkGroup.position.y = RIFTEN_BASELINE;
  const roofMaterial = new THREE.MeshStandardMaterial({
    map: makeArchitectureTexture("#56564f", "#292b28", "tiles", 8041), roughness: 0.96
  });
  mats.roof = roofMaterial;
  mats.water.color.set("#34494b");
  mats.water.roughness = 0.25;

  // Las montañas rodean la cuenca y el caserío; el lago ocupa todo el flanco oeste.
  const waterMat = new THREE.MeshStandardMaterial({
    color: "#30494b", roughness: 0.28, metalness: 0.06
  });
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(250, 520), waterMat);
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(-280, -2.55, 0);
  landmarkGroup.add(lake);

  // El cauce urbano se rellenó: la plaza y las calles ahora forman una superficie
  // continua entre Dryside y Plankside. Se mantienen únicamente el lago exterior
  // y los muelles de madera junto a la costa.
  // Murallas de la ciudad y puerta norte abierta.
  const wallMat = mats.stone;
  const wallTint = "#77796f";
  batch.box(-117.5, 3.0, -207, 195, 6.0, 5.0, wallMat, wallTint);
  batch.box(117.5, 3.0, -207, 195, 6.0, 5.0, wallMat, wallTint);
  for (const [centerZ, length] of [[-168.5,73],[-74,100],[34,100],[150.5,109]]) {
    batch.box(-213, 3.0, centerZ, 5.0, 6.0, length, wallMat, wallTint);
    addCollider(-213, centerZ, 5.0, length, 0.4);
  }
  batch.box(213, 3.0, 0, 5.0, 6.0, 410, wallMat, wallTint);
  batch.box(0, 3.0, 204, 430, 6.0, 5.0, wallMat, wallTint);
  addCollider(-117.5, -207, 195, 5, 0.4);
  addCollider(117.5, -207, 195, 5, 0.4);

  addCollider(213, 0, 5, 410, 0.4);
  addCollider(0, 204, 430, 5, 0.4);

  // Torreones de la puerta y almenas.
  for (const x of [-15, 15]) {
    batch.box(x, 5.5, -207, 9, 11, 9, mats.stoneLight, "#929187");
    batch.box(x, 11.4, -207, 10.5, 0.8, 10.5, mats.stone, "#555950");
    batch.box(x, 13.5, -207, 6.0, 4.6, 6.0, roofMaterial, "#4c4d46");
  }
  batch.box(0, 9.0, -207, 18, 1.1, 7.0, mats.stone, "#555951");
  for (const x of [-198, -178, -158, -138, -118, -98, -78, -58, -38, 38, 58, 78, 98, 118, 138, 158, 178, 198]) {
    for (const z of [-207, 204]) batch.box(x, 6.5, z, 2.0, 1.0, 2.0, mats.stoneLight, "#99978a");
  }

  // Calles altas de Dryside, calles comerciales y pasarelas de Plankside.
  const road = (x1, z1, x2, z2, width, mat = mats.path) => {
    const dx = x2 - x1, dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const segments = Math.max(1, Math.ceil(length / 12));
    for (let i = 0; i < segments; i += 1) {
      const t = (i + 0.5) / segments;
      const x = THREE.MathUtils.lerp(x1, x2, t);
      const z = THREE.MathUtils.lerp(z1, z2, t);
      const surfaceY = terrainHeight(x, z) + 0.14;
      batch.box(x, surfaceY - RIFTEN_BASELINE, z, width, 0.26, length / segments + 0.65, mat, "#8b806d", yaw);
    }
  };
  road(5, -178, 24, 148, 7.5, mats.stone);
  road(24, -112, 180, -112, 5.2, mats.stone);
  road(14, -48, 197, -48, 5.0, mats.stone);
  road(8, 30, 200, 30, 5.0, mats.stone);
  road(20, 92, 193, 92, 5.2, mats.stone);
  road(25, 145, 67, 151, 6.0, mats.stone);
  road(67, 151, 112, 174, 6.0, mats.stone);
  road(20, 92, 72, 103, 6.0, mats.stone);
  road(72, 103, 120, 110, 6.0, mats.stone);
  road(-61, -160, -61, 133, 5.0, mats.wood);
  road(-48, -160, -48, 133, 3.4, mats.wood);
  road(-4, -160, -4, 133, 3.4, mats.stone);
  road(-145, -143, -49, -143, 4.0, mats.wood);
  road(-172, -78, -48, -78, 3.8, mats.wood);
  road(-174, -10, -43, -10, 4.3, mats.wood);
  road(-170, 58, -44, 58, 3.8, mats.wood);
  road(-165, 116, -45, 116, 4.0, mats.wood);

  // Muelles en pilotes: calles de tablones y tres espigones sobre el lago.
  for (const z of [-128, -20, 88]) {
    batch.box(-205, 0.08, z, 95, 0.34, 5.4, mats.wood, "#60452f");
    for (let x = -246; x < -160; x += 2.8) {
      batch.box(x, 0.29, z, 2.55, 0.12, 5.15, mats.woodLight, (Math.round(x) % 2) ? "#8c704d" : "#a3845e");
    }
    for (const x of [-244, -220, -194, -168]) {
      batch.box(x, -0.65, z - 2.1, 0.5, 2.6, 0.5, mats.wood, "#473324");
      batch.box(x, -0.65, z + 2.1, 0.5, 2.6, 0.5, mats.wood, "#473324");
      batch.box(x, 1.0, z - 2.1, 0.28, 1.6, 0.28, mats.woodLight, "#593d29");
      batch.box(x, 1.0, z + 2.1, 0.28, 1.6, 0.28, mats.woodLight, "#593d29");
    }
  }
  // El lago no es suelo: solo se puede caminar por los tres espigones.
  for (const [centerZ, length] of [[-165.5,69],[-74,102],[34,102],[145.5,109]]) {
    addCollider(-280, centerZ, 250, length, 0.15);
  }
  addCollider(-407, 0, 4, 520, 0.2);

  // Pasarelas cortas que conectan viviendas, mercado, muelles y puentes.
  for (const z of [-145, -78, -10, 58, 116]) {
    batch.box(-91, 0.10, z, 70, 0.20, 3.2, mats.wood, "#6a4d34");
  }
  for (const z of [-128, -20, 88]) {
    batch.box(-103, 0.12, z, 112, 0.24, 4.0, mats.wood, "#76583a");
  }

  // Fortaleza señorial sobre la meseta más alta de Riften.
  const fortressBaseY = terrainHeight(120, 149);
  const fortressLift = fortressBaseY - RIFTEN_BASELINE;
  const keepYard = new THREE.Mesh(new THREE.BoxGeometry(124, 1.1, 112), mats.stone);
  keepYard.position.set(120, fortressLift + 0.35, 149);
  landmarkGroup.add(keepYard);

  // Murallas de contención de la meseta y patio interior de la fortaleza.
  for (const x of [58, 182]) {
    batch.box(x, fortressLift + 3.5, 149, 3.0, 7.0, 112, mats.stoneLight, "#77786f");
    addCollider(x, 149, 3.0, 112, 0.35);
  }
  batch.box(120, fortressLift + 3.5, 205, 124, 7.0, 3.0, mats.stoneLight, "#77786f");
  addCollider(120, 205, 124, 3.0, 0.35);

  // La puerta principal queda abierta y alineada con la entrada del gran salón.
  batch.box(76, fortressLift + 3.5, 93, 36, 7.0, 3.0, mats.stoneLight, "#77786f");
  batch.box(164, fortressLift + 3.5, 93, 36, 7.0, 3.0, mats.stoneLight, "#77786f");
  addCollider(76, 93, 36, 3.0, 0.35);
  addCollider(164, 93, 36, 3.0, 0.35);
  for (const x of [99, 141]) {
    batch.box(x, fortressLift + 7.0, 93, 5.5, 14.0, 5.5, mats.stone, "#666b66");
    batch.box(x, fortressLift + 14.5, 93, 6.8, 1.0, 6.8, mats.stoneLight, "#b1ad9e");
    batch.box(x, fortressLift + 18.0, 93, 4.8, 6.0, 4.8, mats.roof, "#514b43");
  }
  batch.box(120, fortressLift + 14.5, 93, 48, 1.2, 3.2, mats.stone, "#6a6e66");
  for (let x = 64; x <= 176; x += 12) {
    batch.box(x, fortressLift + 7.7, 205, 2.2, 1.0, 3.4, mats.stoneLight, "#b1ad9e");
  }
  addRiftenBuilding(batch, {
    name: "Fortaleza del Jarl", x: 124, z: 151, width: 42, depth: 34,
    height: 10.5, yaw: Math.PI, stone: true, keep: true,
    description: "La fortaleza domina el extremo sur de la ciudad, con patio amurallado, torreones y el gran salón del gobernante."
  });

  // Viviendas comerciales del barrio occidental: ahora apoyadas sobre suelo firme.
  const planksideBuildings = [
    { name: "Posada del Canal", x: -78, z: -111, width: 18, depth: 15, height: 8.2, yaw: Math.PI / 2, waterside: false },
    { name: "Casa de Comercio", x: -145, z: -34, width: 14, depth: 12, height: 6.2, yaw: 0, waterside: false },
    { name: "Cervecería del Puerto", x: -148, z: -112, width: 19, depth: 15, height: 8.5, yaw: 0, waterside: false },
    { name: "Pescadería", x: -148, z: 76, width: 15, depth: 12, height: 6.0, yaw: Math.PI / 2, waterside: false },
    { name: "Almacén de Redes", x: -105, z: 126, width: 13, depth: 12, height: 5.8, waterside: false },
    { name: "Casa del Muelle", x: -145, z: 22, width: 12, depth: 11, height: 5.7, waterside: false },
    { name: "Vivienda del Pescador", x: -74, z: 87, width: 12, depth: 10, height: 5.5, waterside: false },
    { name: "Casa de los Barqueros", x: -113, z: -159, width: 12, depth: 11, height: 5.5, waterside: false },
    { name: "Depósito de Mercancías", x: -148, z: 132, width: 14, depth: 12, height: 6.1, waterside: false },
    { name: "Vivienda del Astillero", x: -69, z: 139, width: 11, depth: 10, height: 5.4, waterside: false }
  ];
  for (const building of planksideBuildings) addRiftenBuilding(batch, building);

  // Dryside: viviendas más sólidas, talleres, templo y mansiones.
  const drysideBuildings = [
    { name: "Herrería del Martillo", x: 62, z: -113, width: 16, depth: 14, height: 7.0, yaw: 0 },
    { name: "Hogar de la Ribera", x: 151, z: -139, width: 15, depth: 13, height: 6.2, yaw: Math.PI / 2 },
    { name: "Botica de Elgrim", x: 73, z: 8, width: 13, depth: 12, height: 6.4, yaw: 0 },
    { name: "Templo de Mara", x: 151, z: 18, width: 23, depth: 19, height: 9.2, yaw: Math.PI / 2, stone: true },
    { name: "Mansión de la Familia Noble", x: 154, z: 74, width: 22, depth: 18, height: 9.0, yaw: Math.PI / 2 },
    { name: "Orfanato del Honor", x: 75, z: 105, width: 20, depth: 17, height: 8.0, yaw: 0 },
    { name: "Casa de los Guardias", x: 43, z: -53, width: 15, depth: 13, height: 6.5, yaw: 0 },
    { name: "Residencia del Este", x: 111, z: -62, width: 13, depth: 12, height: 6.0, yaw: 0 },
    { name: "Casa del Curtidor", x: 166, z: -70, width: 12, depth: 11, height: 5.7, yaw: Math.PI / 2 },
    { name: "Casa de la Herborista", x: 48, z: 49, width: 12, depth: 11, height: 5.8, yaw: 0 },
    { name: "Casa de los Tejedores", x: 103, z: 51, width: 13, depth: 12, height: 6.0, yaw: 0 },
    { name: "Casa del Escriba", x: 184, z: 119, width: 12, depth: 11, height: 5.8, yaw: Math.PI / 2 },
    { name: "Casa del Cantero", x: 31, z: 145, width: 12, depth: 11, height: 5.6, yaw: 0 },
    { name: "Casa de la Guardia Sur", x: 181, z: 157, width: 13, depth: 12, height: 6.2, yaw: Math.PI },
    { name: "Casa del Curtidor Viejo", x: 44, z: -160, width: 13, depth: 11, height: 5.8, yaw: 0 },
    { name: "Casa del Carpintero", x: 113, z: -176, width: 14, depth: 12, height: 6.0, yaw: 0 },
    { name: "Casa de la Orilla", x: 174, z: -160, width: 13, depth: 12, height: 5.8, yaw: Math.PI / 2 }
  ];
  for (const building of drysideBuildings) addRiftenBuilding(batch, building);

  // Puestos, redes, cajas, barriles y botes: todos instanciados en pocas llamadas.
  addRiftenMarket(batch, landmarkGroup);
  for (const [x, z, tint] of [
    [-151, -13, "#866344"], [-137, -48, "#6d5138"], [-179, 65, "#8b6a47"],
    [-213, -129, "#6f5136"], [-213, -20, "#7a5938"], [-213, 91, "#715339"],
    [-88, -127, "#8d6948"], [-63, 112, "#6d5138"]
  ]) {
    const groundOffset = terrainHeight(x, z) - RIFTEN_BASELINE;
    for (let i = 0; i < 3; i += 1) {
      batch.box(x + (i - 1) * 0.75, groundOffset + 0.72 + i * 0.05, z, 0.9, 1.3, 0.9, mats.woodLight, tint);
    }
  }
  // Faroles cálidos: sin luces puntuales ni sombras en tiempo real.
  const lanternMat = new THREE.MeshStandardMaterial({ color: "#ffdca0", emissive: "#d58d37", emissiveIntensity: 0.28 });
  for (const [x, z] of [
    [0, -160], [24, -130], [24, -82], [24, -25], [24, 42], [24, 96],
    [-61, -145], [-61, -75], [-61, -10], [-61, 57], [-61, 118],
    [-112, -44], [-112, 18], [-177, -20], [-177, 85],
    [70, -112], [152, -140], [73, 8], [151, 18], [120, 145]
  ]) {
    const groundOffset = terrainHeight(x, z) - RIFTEN_BASELINE;
    batch.cylinder(x, groundOffset + 1.9, z, 0.12, 3.8, 0.12, mats.wood, "#473323");
    batch.box(x, groundOffset + 3.7, z, 0.65, 0.65, 0.65, mats.iron, "#443e34");
    batch.box(x, groundOffset + 3.7, z, 0.34, 0.38, 0.34, lanternMat, "#ffffff");
    batch.box(x, groundOffset + 4.08, z, 0.78, 0.18, 0.78, mats.wood, "#493323");
  }

  // Acceso exterior norte y establos junto al camino de carruajes.
  const northRoadY = terrainHeight(0, -246) + 0.16;
  batch.box(0, northRoadY, -245, 7.0, 0.3, 82, mats.stone, "#777365");
  batch.box(-39, northRoadY, -249, 72, 0.3, 6.0, mats.stone, "#777365");
  addRiftenBuilding(batch, {
    name: "Establos de la Puerta Norte", x: -78, z: -252, width: 22, depth: 16,
    height: 6.3, yaw: Math.PI / 2,
    description: "Los establos y el puesto de carruajes reciben a quienes llegan desde los caminos de la región."
  });

  // Árboles de abedul dorado y rocas de la cuenca, todo con instancing.
  const birchTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.42, 1, 6), mats.woodLight, 48);
  const birchLeaves = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1, flatShading: true }),
    144
  );
  const dummy = new THREE.Object3D();
  let treeIndex = 0, leafIndex = 0;
  const autumnPalette = ["#b58c3f", "#c5a34d", "#a77a35", "#8f9b58", "#c19a43"];
  for (let i = 0; i < 48; i += 1) {
    const angle = (i / 48) * Math.PI * 2;
    const radius = 238 + (i % 4) * 7;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const ground = terrainHeight(x, z);
    dummy.position.set(x, ground + 3.0, z);
    dummy.scale.set(1, 6.0, 1);
    dummy.rotation.set(0, angle, 0);
    dummy.updateMatrix();
    birchTrunk.setMatrixAt(treeIndex++, dummy.matrix);
    for (let crown = 0; crown < 3; crown += 1) {
      const a = angle + crown * 2.1;
      dummy.position.set(x + Math.cos(a) * 2.0, ground + 6.1 + crown * 0.6, z + Math.sin(a) * 1.8);
      const size = 2.0 + ((i + crown) % 3) * 0.42;
      dummy.scale.set(size * 1.2, size * 0.78, size);
      dummy.rotation.set(0.2, a, 0.15);
      dummy.updateMatrix();
      birchLeaves.setMatrixAt(leafIndex, dummy.matrix);
      birchLeaves.setColorAt(leafIndex, new THREE.Color(autumnPalette[(i + crown) % autumnPalette.length]));
      leafIndex += 1;
    }
  }
  birchTrunk.count = treeIndex;
  birchLeaves.count = leafIndex;
  birchTrunk.instanceMatrix.needsUpdate = true;
  birchLeaves.instanceMatrix.needsUpdate = true;
  if (birchLeaves.instanceColor) birchLeaves.instanceColor.needsUpdate = true;
  birchTrunk.computeBoundingSphere();
  birchLeaves.computeBoundingSphere();
  world.add(birchTrunk, birchLeaves);

  const rockMesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: "#777d78", roughness: 1, flatShading: true }),
    80
  );
  let rockIndex = 0;
  for (let i = 0; i < 80; i += 1) {
    const angle = (i / 80) * Math.PI * 2 + (i % 3) * 0.08;
    const radius = 255 + (i % 5) * 8;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    dummy.position.set(x, terrainHeight(x, z) + 1.2, z);
    const scale = 2.2 + (i % 4) * 1.1;
    dummy.scale.set(scale * 1.35, scale, scale);
    dummy.rotation.set(i * 0.2, i * 0.71, i * 0.13);
    dummy.updateMatrix();
    rockMesh.setMatrixAt(rockIndex++, dummy.matrix);
  }
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.computeBoundingSphere();
  world.add(rockMesh);

  batch.flush(world);
  mergeStaticMeshes(landmarkGroup);
  world.add(landmarkGroup);

  // Los habitantes se ubican en los ejes de circulación y junto a los comercios.
  const people = [
    [-111, -47, "#9a5948", "Madesi, joyero", "Un comerciante del mercado que trabaja con metales y piedras preciosas."],
    [-82, -91, "#54717b", "Keerava, posadera", "La posadera conoce a todos los viajeros que llegan por los muelles."],
    [-150, -5, "#6c7950", "Bersi, mercader", "Compra y vende mercancías de los barcos que atracan en el puerto."],
    [-145, 92, "#8b6545", "Bolli, pescador", "Vive del lago y conoce los canales mejor que nadie."],
    [60, -90, "#8a684d", "Balimund, herrero", "Trabaja el hierro y mantiene las herramientas de la ciudad."],
    [81, 28, "#647b4e", "Elgrim, alquimista", "Recolecta hierbas y prepara pociones en su tienda."],
    [142, 42, "#ad6542", "Maramal, sacerdote", "Cuida el templo y acompaña las ceremonias de la ciudad."],
    [73, 119, "#79a84d", "Guardiana del orfanato", "Protege a los niños que viven en el barrio sur."],
    [115, 121, "#5274a8", "Guardia de la fortaleza", "Vigila la entrada al patio del Jarl."],
    [20, -153, "#bd8746", "Guardia de la puerta", "Controla el acceso norte y pregunta a los viajeros por sus asuntos."],
    [-95, 63, "#568e73", "Carpintero de los muelles", "Repara las pasarelas y los pilotes de las casas sobre el agua."],
    [167, -94, "#a65d8b", "Mercader del este", "Trae telas, sal y herramientas desde los caminos orientales."]
  ];
  for (const [x, z, color, name, message] of people) {
    addVillager(x / SETTLEMENT_SPREAD, z / SETTLEMENT_SPREAD, color, name, message);
  }
  addRiftenUnderground();
}

function isInsideUndergroundPassages(x, z) {
  return undergroundPassageSegments.some((segment) => {
    const dx = segment.x2 - segment.x1;
    const dz = segment.z2 - segment.z1;
    const lengthSq = dx * dx + dz * dz || 1;
    const t = THREE.MathUtils.clamp(((x - segment.x1) * dx + (z - segment.z1) * dz) / lengthSq, 0, 1);
    const px = segment.x1 + dx * t;
    const pz = segment.z1 + dz * t;
    return Math.hypot(x - px, z - pz) <= 10.8;
  });
}

function addRiftenUnderground() {
  const pathSets = [
    [[20, -146], [20, -145], [-60, -145], [-120, -118], [-146, -60], [-150, 0], [-95, 55], [-15, 78], [70, 78], [135, 116], [135, 150], [95, 170]],
    [[-95, 55], [-132, 94], [-176, 112]],
    [[70, 78], [90, 28], [145, -18], [188, -36], [198, -82]],
    [[-146, -60], [-216, -60], [-236, -24]],
    [[95, 142], [95, 170]]
  ];
  const rock = new THREE.MeshStandardMaterial({ color: "#545b59", roughness: 1, flatShading: true });
  const floorMat = new THREE.MeshStandardMaterial({ color: "#77756b", roughness: 1 });
  const timber = new THREE.MeshStandardMaterial({ color: "#493323", roughness: 1 });
  const torchMat = new THREE.MeshStandardMaterial({
    color: "#ffb95f", emissive: "#d87927", emissiveIntensity: 1.8, roughness: 0.55
  });
  let torchCount = 0;

  for (const points of pathSets) {
    for (let i = 0; i < points.length - 1; i += 1) {
      const [x1, z1] = points[i];
      const [x2, z2] = points[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      const centerX = (x1 + x2) * 0.5;
      const centerZ = (z1 + z2) * 0.5;
      const segment = new THREE.Group();
      segment.position.set(centerX, 0, centerZ);
      segment.rotation.y = yaw;
      world.add(segment);

      undergroundPassageSegments.push({ x1, z1, x2, z2 });

      addMesh(segment, new THREE.BoxGeometry(RIFTEN_TUNNEL_WIDTH, 1.2, length + 1.0), floorMat,
        { x: 0, y: RIFTEN_TUNNEL_FLOOR - 0.6, z: 0 });
      addMesh(segment, new THREE.BoxGeometry(1.6, RIFTEN_TUNNEL_HEIGHT, length + 1.0), rock,
        { x: -RIFTEN_TUNNEL_WIDTH / 2 + 0.8, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT / 2, z: 0 });
      addMesh(segment, new THREE.BoxGeometry(1.6, RIFTEN_TUNNEL_HEIGHT, length + 1.0), rock,
        { x: RIFTEN_TUNNEL_WIDTH / 2 - 0.8, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT / 2, z: 0 });
      addMesh(segment, new THREE.BoxGeometry(RIFTEN_TUNNEL_WIDTH, 2.0, length + 1.0), rock,
        { x: 0, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT + 1.0, z: 0 });

      for (let along = -length * 0.5 + 10; along < length * 0.5 - 5; along += 18) {
        for (const side of [-1, 1]) {
          addMesh(segment, new THREE.BoxGeometry(0.9, RIFTEN_TUNNEL_HEIGHT, 1.0), timber,
            { x: side * 11.7, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT / 2, z: along });
        }
        addMesh(segment, new THREE.BoxGeometry(24.5, 0.9, 1.0), timber,
          { x: 0, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT - 0.8, z: along });
      }

      if (torchCount < 16) {
        const side = torchCount % 2 === 0 ? -1 : 1;
        const flame = addMesh(segment, new THREE.SphereGeometry(0.75, 8, 6), torchMat,
          { x: side * 10.8, y: RIFTEN_TUNNEL_FLOOR + 18.4, z: 0 });
        addMesh(segment, new THREE.BoxGeometry(0.5, 1.5, 0.5), timber,
          { x: side * 10.8, y: RIFTEN_TUNNEL_FLOOR + 17, z: 0 });
        const light = new THREE.PointLight("#ffb35b", 1.15, 48, 2);
        light.position.copy(flame.position);
        segment.add(light);
        torchCount += 1;
      }
    }
  }

  // Cámaras amplias en los cruces para que los giros no queden estrangulados.
  const junctions = [[20, -145], [-120, -118], [-95, 55], [70, 78], [135, 150], [-216, -60], [188, -36], [95, 142]];
  for (const [x, z] of junctions) {
    const chamber = new THREE.Group();
    chamber.position.set(x, 0, z);
    world.add(chamber);
    addMesh(chamber, new THREE.BoxGeometry(30, 1.2, 30), floorMat,
      { x: 0, y: RIFTEN_TUNNEL_FLOOR - 0.6, z: 0 });
    addMesh(chamber, new THREE.BoxGeometry(30, 2.0, 30), rock,
      { x: 0, y: RIFTEN_TUNNEL_FLOOR + RIFTEN_TUNNEL_HEIGHT + 1.0, z: 0 });
  }

  const addAccess = (name, surfaceX, surfaceZ, tunnelX, tunnelZ, description) => {
    const baseY = terrainHeight(surfaceX, surfaceZ);
    const access = new THREE.Group();
    const dx = tunnelX - surfaceX;
    const dz = tunnelZ - surfaceZ;
    const run = Math.hypot(dx, dz);
    const drop = Math.max(12, baseY - RIFTEN_TUNNEL_FLOOR);
    const stepCount = Math.max(8, Math.ceil(drop / 2.0));
    const stepRise = drop / stepCount;
    const stepRun = run / stepCount;
    access.position.set(surfaceX, baseY, surfaceZ);
    access.rotation.y = Math.atan2(dx, dz);
    world.add(access);

    // El corte del terreno deja visible toda la escalera, protegida por muros laterales.
    for (const side of [-1, 1]) {
      addMesh(access, new THREE.BoxGeometry(2.4, drop + 2.0, run + 1.5), rock, {
        x: side * 8.4, y: -drop * 0.5, z: run * 0.5
      });
      addMesh(access, new THREE.BoxGeometry(2.8, 1.0, 3.0), mats.stone, {
        x: side * 9.2, y: 12.5, z: 0
      });
      addMesh(access, new THREE.BoxGeometry(3.4, 1.0, 3.4), mats.stoneLight, {
        x: side * 9.2, y: 25.2, z: 0
      });
    }
    addMesh(access, new THREE.BoxGeometry(21, 3.0, 3.4), mats.stone, { x: 0, y: 25.0, z: 0 });
    addMesh(access, new THREE.BoxGeometry(13.5, 18, 0.5), mats.dark, { x: 0, y: 10, z: 1.6 });

    // Cada peldaño baja hasta la cota exacta del piso del túnel.
    for (let step = 0; step < stepCount; step += 1) {
      const stairTop = -(step + 1) * stepRise;
      addMesh(access, new THREE.BoxGeometry(12.5, 1.0, stepRun + 0.42), mats.stoneLight, {
        x: 0, y: stairTop - 0.5, z: (step + 0.5) * stepRun
      });
      if (step % 5 === 0) {
        for (const side of [-1, 1]) {
          addMesh(access, new THREE.BoxGeometry(0.45, 2.2, 0.45), timber, {
            x: side * 6.9, y: stairTop + 1.0, z: (step + 0.5) * stepRun
          });
        }
      }
    }
    const railAngle = Math.atan2(drop, run);
    for (const side of [-1, 1]) {
      addMesh(access, new THREE.BoxGeometry(0.45, 0.45, run + 1.0), timber, {
        x: side * 6.9, y: -drop * 0.5 + 1.2, z: run * 0.5
      }, { x: railAngle });
    }
    addMesh(access, new THREE.BoxGeometry(15, 0.5, 2.2), mats.wood, { x: 0, y: 27, z: 0 });
    interactables.push({
      action: "undergroundEnter",
      name,
      x: surfaceX,
      z: surfaceZ,
      radius: 12,
      tunnelPosition: { x: tunnelX, z: tunnelZ },
      description,
      hint: "Presioná E para bajar por la escalera hasta los pasajes subterráneos."
    });
    interactables.push({
      action: "undergroundExit",
      name: "Subir a la superficie",
      x: tunnelX,
      z: tunnelZ,
      radius: 13,
      surfacePosition: { x: surfaceX, z: surfaceZ },
      description: "Una escalera de piedra conduce de nuevo a las calles de Riften.",
      hint: "Presioná E para volver a la superficie."
    });
  };

  for (const route of RIFTEN_UNDERGROUND_ACCESS) {
    addAccess(route.name, route.surfaceX, route.surfaceZ, route.tunnelX, route.tunnelZ, route.description);
  }
}

function addEnvironment() {
  addGround();
  addGreatCliffDetails();
  addRiftenEnvironment();
  addWhiterunEnvironment();
  addWinterholdEnvironment();
  addNordicRoadNetwork();
  addOuterWildlands();
  addDenseNeighborhoods();
}
function addSkyAndAtmosphere() {
  const skyRadius = 178;
  const skyGeometry = new THREE.SphereGeometry(skyRadius, 36, 24);
  const positions = skyGeometry.getAttribute("position");
  const colors = [];
  const horizon = new THREE.Color("#d8c7aa");
  const middleSky = new THREE.Color("#83a9bd");
  const zenith = new THREE.Color("#355979");
  const color = new THREE.Color();

  for (let i = 0; i < positions.count; i += 1) {
    const height = THREE.MathUtils.clamp(positions.getY(i) / skyRadius, 0, 1);
    if (height < 0.58) {
      color.copy(horizon).lerp(middleSky, THREE.MathUtils.smoothstep(height, 0, 0.58));
    } else {
      color.copy(middleSky).lerp(zenith, THREE.MathUtils.smoothstep(height, 0.58, 1));
    }
    colors.push(color.r, color.g, color.b);
  }

  skyGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const sky = new THREE.Mesh(
    skyGeometry,
    new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false
    })
  );
  sky.renderOrder = -1000;
  scene.add(sky);

  const sunGlow = new THREE.Mesh(
    new THREE.SphereGeometry(6.5, 16, 12),
    new THREE.MeshBasicMaterial({ color: "#f6d9a8", transparent: true, opacity: 0.16, depthWrite: false, fog: false })
  );
  sunGlow.position.set(-76, 76, 40);
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(3.4, 18, 14),
    new THREE.MeshBasicMaterial({ color: "#fff0cb", fog: false })
  );
  sun.position.copy(sunGlow.position);
  scene.add(sunGlow, sun);

  const cloudMaterial = new THREE.MeshBasicMaterial({
    color: "#f4f0e6", transparent: true, opacity: 0.48, depthWrite: false, fog: false
  });
  const clouds = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), cloudMaterial, 54);
  const dummy = new THREE.Object3D();
  let cloudSeed = 2707;
  const random = () => {
    cloudSeed = (cloudSeed * 1664525 + 1013904223) >>> 0;
    return cloudSeed / 4294967296;
  };
  let cloudIndex = 0;
  for (let i = 0; i < 18; i += 1) {
    const angle = i * 2.399;
    const radius = 31 + (i % 6) * 7;
    const baseX = Math.cos(angle) * radius;
    const baseZ = Math.sin(angle) * radius;
    for (let puff = 0; puff < 3; puff += 1) {
      const size = 3.3 + random() * 2.4;
      dummy.position.set(
        baseX + (puff - 1) * 4.2,
        31 + (i % 4) * 3.2 + (puff === 1 ? 1.0 : 0),
        baseZ + (puff % 2) * 2.8
      );
      dummy.scale.set(size, 1.0 + random() * 0.45, size * 0.7);
      dummy.rotation.y = angle * 0.2;
      dummy.updateMatrix();
      clouds.setMatrixAt(cloudIndex++, dummy.matrix);
    }
  }
  clouds.instanceMatrix.needsUpdate = true;
  clouds.computeBoundingSphere();
  clouds.renderOrder = -2;
  scene.add(clouds);
}

function addLights() {
  addSkyAndAtmosphere();
  const hemisphere = new THREE.HemisphereLight("#d8e2e0", "#565b4c", 1.75);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight("#f2dfb9", 2.25);
  sun.position.set(-65, 80, 34);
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
  if (isUnderground) return !isInsideUndergroundPassages(x, z);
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
    const speed = running ? 40.0 : 24.5;
    const nextX = player.position.x + direction.x * speed * delta;
    const nextZ = player.position.z + direction.z * speed * delta;

    if (!isBlocked(nextX, player.position.z)) player.position.x = nextX;
    if (!isBlocked(player.position.x, nextZ)) player.position.z = nextZ;
    if (!activeInterior) player.position.y = isUnderground ? RIFTEN_TUNNEL_FLOOR : worldWalkHeight(player.position.x, player.position.z);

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

  if (!activeInterior) player.position.y = isUnderground ? RIFTEN_TUNNEL_FLOOR : worldWalkHeight(player.position.x, player.position.z);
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
      villager.group.position.set(targetX, worldWalkHeight(targetX, targetZ), targetZ);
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
    player.position.x * 0.1,
    (player.position.y + (firstPerson ? 16.2 : 14.0)) * 0.1,
    player.position.z * 0.1
  );
  if (firstPerson) {
    const forward = new THREE.Vector3(
      -Math.sin(cameraYaw) * Math.cos(cameraPitch),
      Math.sin(cameraPitch),
      -Math.cos(cameraYaw) * Math.cos(cameraPitch)
    );
    camera.position.lerp(target, 1 - Math.exp(-14 * delta));
    camera.lookAt(target.clone().add(forward.multiplyScalar(2.4)));
    return;
  }

  const distance = 1.05;
  const height = 0.51 + cameraPitch * 0.35;
  const offset = new THREE.Vector3(
    Math.sin(cameraYaw) * distance,
    height,
    Math.cos(cameraYaw) * distance
  );
  const desiredPosition = target.clone().add(offset);
  camera.position.lerp(desiredPosition, 1 - Math.exp(-5.5 * delta));
  camera.lookAt(target);
}


const INTERACTION_CELL_SIZE = 32;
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
    // Bajo tierra solo son válidas las salidas; los edificios de la superficie
    // no deben poder activarse a través del techo del túnel.
    if (isUnderground && item.action !== "undergroundExit") continue;
    if (!isUnderground && item.action === "undergroundExit") continue;
    const distance = Math.hypot(player.position.x - item.x, player.position.z - item.z);
    if (distance < item.radius && distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }

  nearestInteractable = best;
  if (best && !dialogOpen) {
    promptElement.classList.remove("hidden");
    promptLabel.textContent = best.action === "enter" ? "Entrar: " + best.name :
      best.action === "exit" ? "Salir al reino" :
      best.action === "undergroundEnter" ? "Bajar: " + best.name :
      best.action === "undergroundExit" ? "Subir a la superficie" : best.name;
  } else {
    promptElement.classList.add("hidden");
  }

  if (activeInterior) {
    locationName.textContent = "Interior: " + activeInterior.name;
  } else if (isUnderground) {
    locationName.textContent = "Pasajes subterráneos de Riften";
  } else if (player.position.z < -320) {
    locationName.textContent = player.position.x > 35 ? "Colegio de Hibernalia" : "Hibernalia";
  } else if (player.position.x > 275 && player.position.z > -140 && player.position.z < 205) {
    locationName.textContent = player.position.z < -45 ? "Distrito de la Nube — Carrera Blanca" :
      player.position.z < 55 ? "Distrito del Viento — Carrera Blanca" : "Distrito de la Llanura — Carrera Blanca";
  } else if (player.position.z > 125 && player.position.x > 65 && player.position.x < 210) {
    locationName.textContent = "Fortaleza del Jarl — Riften";
  } else if (player.position.x < -145 && player.position.z > -260) {
    locationName.textContent = "Muelles de Plankside";
  } else if (player.position.x < -75 && player.position.z > -260) {
    locationName.textContent = "Mercado y barrio del canal";
  } else if (Math.abs(player.position.x + 26) < 19 && player.position.z > -260) {
    locationName.textContent = "Canal de Riften";
  } else if (player.position.x > 35 && player.position.z > -260 && player.position.z < 205) {
    locationName.textContent = "Dryside — Riften";
  } else {
    locationName.textContent = "Calles de la ciudad";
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
    if (nearestInteractable.action === "undergroundEnter") {
      const destination = nearestInteractable.tunnelPosition;
      isUnderground = true;
      player.position.set(destination.x, RIFTEN_TUNNEL_FLOOR, destination.z);
      cameraYaw = Math.PI;
      showToast("Entraste a los pasajes subterráneos de Riften.");
      return;
    }
    if (nearestInteractable.action === "undergroundExit") {
      const destination = nearestInteractable.surfacePosition;
      isUnderground = false;
      player.position.set(destination.x, terrainHeight(destination.x, destination.z), destination.z);
      cameraYaw = Math.PI;
      showToast("Volviste a las calles de Riften.");
      return;
    }
    if (nearestInteractable.action === "enter") { enterInterior(nearestInteractable); return; }
    openDialog(nearestInteractable);
  } else {
    showToast("No hay nadie cerca para interactuar.");
  }
}


function clearTouchMovement() {
  ["KeyW","KeyA","KeyS","KeyD"].forEach((key) => keys.delete(key));
  if (moveStick) moveStick.style.transform = "translate(-50%, -50%)";
}
if (movePad && moveStick) {
  const updateJoystick = (event) => {
    const rect = movePad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const max = rect.width * 0.31;
    const dx = event.clientX - cx;
    const dy = event.clientY - cy;
    const length = Math.hypot(dx, dy) || 1;
    const scale = Math.min(1, max / length);
    const x = dx * scale;
    const y = dy * scale;
    moveStick.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
    ["KeyW","KeyA","KeyS","KeyD"].forEach((key) => keys.delete(key));
    if (y < -max * 0.22) keys.add("KeyW");
    if (y > max * 0.22) keys.add("KeyS");
    if (x < -max * 0.22) keys.add("KeyA");
    if (x > max * 0.22) keys.add("KeyD");
  };
  movePad.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    joystickPointer = event.pointerId;
    movePad.setPointerCapture(event.pointerId);
    updateJoystick(event);
  });
  movePad.addEventListener("pointermove", (event) => {
    if (event.pointerId === joystickPointer) updateJoystick(event);
  });
  const releaseJoystick = (event) => {
    if (event.pointerId !== joystickPointer) return;
    joystickPointer = null;
    clearTouchMovement();
  };
  movePad.addEventListener("pointerup", releaseJoystick);
  movePad.addEventListener("pointercancel", releaseJoystick);
}
if (runTouch) {
  runTouch.addEventListener("pointerdown", (event) => { event.preventDefault(); keys.add("ShiftLeft"); });
  ["pointerup","pointercancel","pointerleave"].forEach((type) => runTouch.addEventListener(type, () => keys.delete("ShiftLeft")));
}
interactTouch?.addEventListener("click", () => interact());
cameraTouch?.addEventListener("click", () => toggleCameraMode());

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
  player.rotation.y = Math.PI;
  camera.position.set(0, 0.7, -20.3);
  camera.lookAt(0, 0.2, -18.4);
  const subtitle = document.querySelector(".brand-subtitle");
  if (subtitle) subtitle.textContent = "TRES CIUDADES, UN REINO";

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