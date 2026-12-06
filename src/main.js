import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import kingModelUrl from "../king-animations (1).glb?url";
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
scene.background = new THREE.Color("#b8d5d2");
scene.fog = new THREE.Fog("#b8d5d2", 48, 112);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 180);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
worldElement.appendChild(renderer.domElement);

const clock = new THREE.Clock();
const colliders = [];
const interactables = [];
const villagers = [];
const keys = new Set();

const world = new THREE.Group();
scene.add(world);

const player = new THREE.Group();
world.add(player);
player.position.set(0, 0, 15);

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

const material = (color, roughness = 1) => new THREE.MeshStandardMaterial({ color, roughness });
const mats = {
  grass: material("#789b61"),
  grassLight: material("#8eaa70"),
  path: material("#c0b49a"),
  pathDark: material("#9e927b"),
  stone: material("#8b8e86"),
  stoneLight: material("#b4b4a5"),
  wood: material("#694a32"),
  woodLight: material("#9a7047"),
  roof: material("#79483b"),
  roofBlue: material("#526b72"),
  plaster: material("#e4d3ad"),
  plasterGold: material("#c9ad79"),
  dark: material("#303b37"),
  water: new THREE.MeshStandardMaterial({ color: "#70b6c0", roughness: 0.25, metalness: 0.1 }),
  leaf: material("#527a4a"),
  leafLight: material("#749653"),
  trunk: material("#76553a"),
  iron: material("#59615e", 0.65)
};

function addMesh(parent, geometry, mat, position, rotation) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(position.x || 0, position.y || 0, position.z || 0);
  if (rotation) mesh.rotation.set(rotation.x || 0, rotation.y || 0, rotation.z || 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addCollider(x, z, width, depth, padding = 0.65) {
  colliders.push({
    minX: x - width / 2 - padding,
    maxX: x + width / 2 + padding,
    minZ: z - depth / 2 - padding,
    maxZ: z + depth / 2 + padding
  });
}

function addGround() {
  addMesh(world, new THREE.PlaneGeometry(112, 112), mats.grass, { x: 0, y: -0.09, z: 0 }, { x: -Math.PI / 2 });
  const patchGeometry = new THREE.CircleGeometry(16, 32);
  const patch = addMesh(world, patchGeometry, mats.grassLight, { x: 0, y: -0.075, z: 5 }, { x: -Math.PI / 2 });
  patch.scale.set(1.2, 0.82, 1);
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

function addRoadStrip(x1, z1, x2, z2, width = 3.8) {
  const length = Math.hypot(x2 - x1, z2 - z1);
  const angle = Math.atan2(x2 - x1, z2 - z1);
  const road = addMesh(world, new THREE.BoxGeometry(width, 0.11, length), mats.path, {
    x: (x1 + x2) / 2,
    y: -0.012,
    z: (z1 + z2) / 2
  });
  road.rotation.y = angle;
  road.castShadow = false;
}

function addTree(x, z, scale = 1, variant = 0) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.scale.setScalar(scale);
  world.add(group);
  addMesh(group, new THREE.CylinderGeometry(0.22, 0.34, 1.8, 6), mats.trunk, { x: 0, y: 0.9, z: 0 });
  const leafMat = variant % 2 ? mats.leafLight : mats.leaf;
  const crown = addMesh(group, new THREE.ConeGeometry(1.25, 2.6, 7), leafMat, { x: 0, y: 2.65, z: 0 });
  crown.rotation.y = Math.random() * Math.PI;
  const crown2 = addMesh(group, new THREE.ConeGeometry(0.9, 1.8, 7), leafMat, { x: 0.15, y: 3.35, z: 0.05 });
  crown2.rotation.y = Math.random() * Math.PI;
  return group;
}

function addLantern(x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  world.add(group);
  addMesh(group, new THREE.CylinderGeometry(0.09, 0.13, 2.5, 6), mats.wood, { x: 0, y: 1.25, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.48, 0.52, 0.48), mats.iron, { x: 0, y: 2.6, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.28, 0.32, 0.28), new THREE.MeshStandardMaterial({ color: "#ffe4a1", emissive: "#d99a37", emissiveIntensity: 0.65 }), { x: 0, y: 2.6, z: 0 });
  addMesh(group, new THREE.ConeGeometry(0.38, 0.3, 4), mats.wood, { x: 0, y: 3.02, z: 0 });
}

function addHouse(name, x, z, color, roofColor, width = 7, depth = 6, height = 4.1) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  world.add(group);

  addMesh(group, new THREE.BoxGeometry(width, height, depth), material(color), { x: 0, y: height / 2, z: 0 });
  addMesh(group, new THREE.ConeGeometry(width * 0.76, 2.6, 4), material(roofColor), { x: 0, y: height + 1.2, z: 0 }, { y: Math.PI / 4 });
  addMesh(group, new THREE.BoxGeometry(1.25, 2.25, 0.16), mats.wood, { x: 0, y: 1.12, z: depth / 2 + 0.09 });
  addMesh(group, new THREE.BoxGeometry(0.95, 1.05, 0.13), mats.dark, { x: -width * 0.29, y: 2.45, z: depth / 2 + 0.1 });
  addMesh(group, new THREE.BoxGeometry(0.95, 1.05, 0.13), mats.dark, { x: width * 0.29, y: 2.45, z: depth / 2 + 0.1 });
  addMesh(group, new THREE.BoxGeometry(1.12, 0.12, 0.22), mats.woodLight, { x: -width * 0.29, y: 2.45, z: depth / 2 + 0.18 });
  addMesh(group, new THREE.BoxGeometry(1.12, 0.12, 0.22), mats.woodLight, { x: width * 0.29, y: 2.45, z: depth / 2 + 0.18 });

  if (name === "Herrería") {
    addMesh(group, new THREE.BoxGeometry(1.2, 0.75, 0.9), mats.iron, { x: -width / 2 - 0.8, y: 0.4, z: 0.4 });
    addMesh(group, new THREE.CylinderGeometry(0.12, 0.12, 1.5, 6), mats.iron, { x: -width / 2 - 0.9, y: 2.0, z: -1.3 });
  }
  if (name === "Herbalista") {
    addMesh(group, new THREE.BoxGeometry(1.3, 1.2, 0.55), mats.wood, { x: width / 2 + 0.65, y: 0.6, z: 0.3 });
    for (let i = 0; i < 3; i += 1) {
      addMesh(group, new THREE.CylinderGeometry(0.12, 0.15, 0.48, 7), i === 1 ? mats.leafLight : mats.woodLight, { x: width / 2 + 0.65 + (i - 1) * 0.35, y: 1.45, z: 0.25 });
    }
  }
  addCollider(x, z, width + 1.1, depth + 1.1, 0.8);
  interactables.push({
    name,
    x,
    z: z + depth / 2 + 2.8,
    radius: 3.8,
    description: getBuildingDescription(name),
    hint: "Acercate para conocer este lugar."
  });
  return group;
}

function getBuildingDescription(name) {
  const descriptions = {
    "Taberna": "La taberna reúne viajeros, mercaderes y aventureros. Más adelante podrás escuchar rumores, conocer héroes y reclutar nuevos compañeros.",
    "Herrería": "El herrero trabaja desde temprano. Aquí vas a poder comprar, fabricar y mejorar las armas y armaduras de tus aventureros.",
    "Herbalista": "La herbalista conoce las plantas del reino y sus propiedades. Podrás comprar remedios, investigar enfermedades y negociar antídotos.",
    "Mercado": "Los comerciantes ofrecen alimentos, materiales y mercancías. Desde aquí podrás desarrollar el comercio del reino.",
    "Casa del pueblo": "Las viviendas forman el corazón del reino. Sus habitantes tendrán trabajos, necesidades, historias y problemas que podrán llegar hasta tu trono."
  };
  return descriptions[name] || "Este lugar formará parte de la vida cotidiana del reino.";
}

function addCastle() {
  const castle = new THREE.Group();
  castle.position.set(0, 0, -27);
  world.add(castle);

  addMesh(castle, new THREE.BoxGeometry(17, 8, 11), mats.stoneLight, { x: 0, y: 4, z: 0 });
  addMesh(castle, new THREE.BoxGeometry(11, 11, 8), mats.stone, { x: 0, y: 5.5, z: -1.1 });
  addMesh(castle, new THREE.ConeGeometry(4.5, 4, 4), mats.roofBlue, { x: 0, y: 13, z: -1.1 }, { y: Math.PI / 4 });

  for (const side of [-1, 1]) {
    for (const front of [-1, 1]) {
      const tx = side * 7.1;
      const tz = front * 4.2;
      addMesh(castle, new THREE.CylinderGeometry(1.35, 1.55, 10.2, 8), mats.stone, { x: tx, y: 5.1, z: tz });
      addMesh(castle, new THREE.ConeGeometry(1.65, 3.5, 8), mats.roof, { x: tx, y: 11.9, z: tz });
      addMesh(castle, new THREE.CylinderGeometry(1.4, 1.4, 0.55, 8), mats.stoneLight, { x: tx, y: 10.4, z: tz });
    }
  }

  addMesh(castle, new THREE.BoxGeometry(2.2, 4.5, 0.2), mats.wood, { x: 0, y: 2.25, z: 5.62 });
  addMesh(castle, new THREE.BoxGeometry(0.85, 1.35, 0.18), mats.dark, { x: -4.5, y: 5.0, z: 5.62 });
  addMesh(castle, new THREE.BoxGeometry(0.85, 1.35, 0.18), mats.dark, { x: 4.5, y: 5.0, z: 5.62 });

  for (let x = -7.5; x <= 7.5; x += 1.5) {
    addMesh(castle, new THREE.BoxGeometry(0.72, 0.72, 0.72), mats.stoneLight, { x, y: 8.35, z: 0 });
  }

  addCollider(0, -27, 20, 15, 1.5);
  interactables.push({
    name: "Castillo real",
    x: 0,
    z: -17.5,
    radius: 5,
    description: "Tu hogar y centro del poder. Aquí estará la sala del trono, recibirás las peticiones de los habitantes y tomarás las decisiones que marcarán el futuro del reino.",
    hint: "Entrá al castillo para gobernar."
  });

  const courtyard = addMesh(world, new THREE.BoxGeometry(23, 0.12, 13), mats.pathDark, { x: 0, y: -0.02, z: -13.1 });
  courtyard.castShadow = false;
}

function addWallsAndGate() {
  const wallMaterial = mats.stone;
  const wallHeight = 4.2;
  const wallY = wallHeight / 2;

  function wall(x, z, width, depth) {
    addMesh(world, new THREE.BoxGeometry(width, wallHeight, depth), wallMaterial, { x, y: wallY, z });
    const count = Math.floor(width / 2.2);
    for (let i = 0; i <= count; i += 1) {
      const px = x - width / 2 + (width * i) / Math.max(count, 1);
      addMesh(world, new THREE.BoxGeometry(0.9, 0.75, depth + 0.15), mats.stoneLight, { x: px, y: wallHeight + 0.25, z });
    }
  }

  wall(0, -44, 88, 1.8);
  wall(-44, 0, 1.8, 88);
  wall(44, 0, 1.8, 88);
  wall(-23, 44, 42, 1.8);
  wall(23, 44, 42, 1.8);

  for (const x of [-3.5, 3.5]) {
    addMesh(world, new THREE.BoxGeometry(2.5, 7.2, 2.6), mats.stone, { x, y: 3.6, z: 44 });
    addMesh(world, new THREE.ConeGeometry(1.8, 2.3, 4), mats.roof, { x, y: 8.3, z: 44 }, { y: Math.PI / 4 });
  }
  const gateTop = addMesh(world, new THREE.BoxGeometry(5.1, 1.8, 2.4), mats.stone, { x: 0, y: 6.6, z: 44 });
  gateTop.castShadow = true;

  colliders.push(
    { minX: -45, maxX: -43, minZ: -44, maxZ: 44 },
    { minX: 43, maxX: 45, minZ: -44, maxZ: 44 },
    { minX: -44, maxX: 44, minZ: -45, maxZ: -43 },
    { minX: -44, maxX: -3.9, minZ: 43, maxZ: 45 },
    { minX: 3.9, maxX: 44, minZ: 43, maxZ: 45 }
  );
}

function addFountain() {
  const group = new THREE.Group();
  group.position.set(0, 0, 4);
  world.add(group);
  addMesh(group, new THREE.CylinderGeometry(3.1, 3.5, 0.8, 12), mats.stone, { x: 0, y: 0.4, z: 0 });
  addMesh(group, new THREE.CylinderGeometry(2.75, 2.75, 0.12, 12), mats.water, { x: 0, y: 0.86, z: 0 });
  addMesh(group, new THREE.CylinderGeometry(0.65, 0.8, 1.6, 8), mats.stoneLight, { x: 0, y: 1.1, z: 0 });
  addMesh(group, new THREE.SphereGeometry(0.55, 8, 6), mats.water, { x: 0, y: 2.05, z: 0 });
  addCollider(0, 4, 5.5, 5.5, 0.55);
}

function addVillager(x, z, color, name, message) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  world.add(group);

  const robeMat = material(color);
  addMesh(group, new THREE.CylinderGeometry(0.34, 0.48, 1.0, 6), robeMat, { x: 0, y: 0.95, z: 0 });
  addMesh(group, new THREE.SphereGeometry(0.31, 8, 6), material("#e7bd92"), { x: 0, y: 1.67, z: 0 });
  addMesh(group, new THREE.CylinderGeometry(0.34, 0.3, 0.16, 6), mats.wood, { x: 0, y: 1.98, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.12, 0.65, 0.16), robeMat, { x: -0.42, y: 1.03, z: 0 });
  addMesh(group, new THREE.BoxGeometry(0.12, 0.65, 0.16), robeMat, { x: 0.42, y: 1.03, z: 0 });

  villagers.push({
    group,
    home: new THREE.Vector3(x, 0, z),
    phase: Math.random() * Math.PI * 2,
    radius: 1.1 + Math.random() * 1.4
  });

  interactables.push({
    name,
    x,
    z: z + 1.2,
    radius: 2.5,
    description: message,
    hint: "Hablá con el habitante."
  });
}

function addEnvironment() {
  addGround();

  addRoadStrip(0, 38, 0, -13, 5.2);
  addRoadStrip(-2, 7, -15, 7, 3.8);
  addRoadStrip(2, 7, 15, 7, 3.8);
  addRoadStrip(-15, 6, -15, -11, 3.5);
  addRoadStrip(15, 6, 15, -11, 3.5);
  addRoadStrip(0, -11, 0, -17, 4.2);
  addRoadStrip(-3, 18, -22, 18, 3.1);
  addRoadStrip(3, 18, 22, 18, 3.1);

  addCastle();
  addWallsAndGate();
  addFountain();

  addHouse("Taberna", -17, 7, "#c9ad83", "#78483b", 7.5, 6.5, 4.2);
  addHouse("Herrería", 17, 7, "#b9a17d", "#4e5557", 7.3, 6.5, 4.0);
  addHouse("Herbalista", -17, -11, "#d3c49f", "#64734b", 6.8, 6.0, 3.9);
  addHouse("Mercado", 17, -11, "#d5bd91", "#9a6040", 7.4, 6.2, 4.0);
  addHouse("Casa del pueblo", -27, -4, "#d8c39a", "#5d6b70", 6.4, 5.8, 3.8);
  addHouse("Casa del pueblo", 27, -4, "#d9c69d", "#865345", 6.4, 5.8, 3.8);
  addHouse("Casa del pueblo", -27, 22, "#d8c39a", "#68774f", 6.6, 6.0, 3.9);
  addHouse("Casa del pueblo", 27, 22, "#d8c39a", "#68774f", 6.6, 6.0, 3.9);

  addVillager(-7, 9, "#9a5948", "Marta, la panadera", "«Majestad, el mercado está tranquilo hoy. Ojalá lleguen nuevos aventureros pronto». ");
  addVillager(8, 13, "#54717b", "Tomás, el campesino", "«Majestad, mis campos están creciendo bien. Pero necesito protegerlos de los lobos». ");
  addVillager(-22, 16, "#6c7950", "Aldo, el viajero", "«He oído historias de ruinas antiguas más allá de las murallas». ");
  addVillager(22, -1, "#8b6545", "Elena, la mercader", "«Puedo conseguir mercancías de otros reinos cuando el comercio esté abierto». ");

  addLantern(-8, 7);
  addLantern(8, 7);
  addLantern(-8, -9);
  addLantern(8, -9);
  addLantern(-4, 28);
  addLantern(4, 28);

  const treeSpots = [
    [-37, -34], [-32, -28], [-37, -18], [-35, 2], [-36, 16], [-35, 31],
    [37, -34], [33, -27], [37, -16], [36, 3], [36, 17], [35, 32],
    [-25, -37], [-17, -37], [-8, -37], [8, -37], [18, -37], [26, -37],
    [-31, 34], [-20, 35], [20, 35], [30, 35]
  ];
  treeSpots.forEach((spot, index) => addTree(spot[0], spot[1], 0.82 + Math.random() * 0.38, index));
}

function addLights() {
  const hemisphere = new THREE.HemisphereLight("#e5f4f0", "#64734f", 2.0);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight("#fff0d1", 3.1);
  sun.position.set(-24, 40, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -58;
  sun.shadow.camera.right = 58;
  sun.shadow.camera.top = 58;
  sun.shadow.camera.bottom = -58;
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
          walkAction.timeScale = 0.68;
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
  if (x < -41.5 || x > 41.5 || z < -41.5 || z > 41.5) return true;
  return colliders.some((box) => x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ);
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

    // El GLB mira en sentido opuesto al que espera el controlador: quitamos
    // el giro de 180 grados para que el rey mire hacia donde se desplaza.
    player.rotation.y = Math.atan2(direction.x, direction.z);
    if (running) {
      setActiveAnimation(sprintAction || walkAction, 0.72);
    } else {
      setActiveAnimation(walkAction, 0.68);
    }
  } else if (idleAction) {
    setActiveAnimation(idleAction, 0.8);
  }

  if (mixer) mixer.update(delta);
}

function updateVillagers() {
  villagers.forEach((villager) => {
    villager.phase += 0.35 * clock.getDelta();
    villager.group.position.x = villager.home.x + Math.sin(villager.phase) * villager.radius;
    villager.group.position.z = villager.home.z + Math.cos(villager.phase * 0.7) * villager.radius * 0.55;
    villager.group.rotation.y = Math.sin(villager.phase) * 0.45;
  });
}

function updateCamera(delta) {
  const distance = 7.8;
  const height = 4.0 + cameraPitch * 3;
  const target = new THREE.Vector3(player.position.x, player.position.y + 1.4, player.position.z);
  const offset = new THREE.Vector3(
    Math.sin(cameraYaw) * distance,
    height,
    Math.cos(cameraYaw) * distance
  );
  const desiredPosition = target.clone().add(offset);
  camera.position.lerp(desiredPosition, 1 - Math.exp(-5.5 * delta));
  camera.lookAt(target);
}

function updateNearby() {
  let best = null;
  let bestDistance = Infinity;
  for (const item of interactables) {
    const distance = Math.hypot(player.position.x - item.x, player.position.z - item.z);
    if (distance < item.radius && distance < bestDistance) {
      best = item;
      bestDistance = distance;
    }
  }

  nearestInteractable = best;
  if (best && !dialogOpen) {
    promptElement.classList.remove("hidden");
    promptLabel.textContent = best.name;
  } else {
    promptElement.classList.add("hidden");
  }

  if (player.position.z > 1 && player.position.z < 12 && Math.abs(player.position.x) < 10) {
    locationName.textContent = "Plaza del reino";
  } else if (player.position.z < -15) {
    locationName.textContent = "Distrito del castillo";
  } else if (player.position.z > 30) {
    locationName.textContent = "Puerta principal";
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

function interact() {
  if (dialogOpen) return;
  if (nearestInteractable) {
    openDialog(nearestInteractable);
  } else {
    showToast("No hay nadie cerca para interactuar.");
  }
}

function onKeyDown(event) {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.code === "KeyE" && !event.repeat) interact();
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  elapsed += delta;
  updatePlayer(delta);
  updateCamera(delta);
  updateNearby();
  villagers.forEach((villager) => {
    villager.phase += delta * 0.35;
    villager.group.position.x = villager.home.x + Math.sin(villager.phase) * villager.radius;
    villager.group.position.z = villager.home.z + Math.cos(villager.phase * 0.7) * villager.radius * 0.55;
    villager.group.rotation.y = Math.sin(villager.phase) * 0.45;
  });
  renderer.render(scene, camera);
}

async function start() {
  addLights();
  addEnvironment();
  camera.position.set(0, 5.5, 23);
  camera.lookAt(0, 1, 15);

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