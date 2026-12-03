// Mundo 3D low-poly fiel a docs/diagrama-lowpoly.png. Solo LEE el estado del motor (CLAUDE.md §8).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PALETTE as C } from '../config/palette';
import { PRODUCTS, PRODUCT_IDS } from '../config/game';
import { ROLE_LABEL, SEAT_ROLES } from '../config/roles';
import type { SeatRole, SimEvent, SimState, ProductId } from '../sim/types';
import type { AllKpis } from '../sim/kpi';
import type { Seats } from '../net/protocol';

type V3 = [number, number, number];

// Posiciones de anclaje (coinciden con el diagrama)
export const ANCHORS = {
  host: [0, 0, -7.2] as V3,
  suppliers: { pan: [-17.5, 0, -5.5], textil: [-17.5, 0, -0.5], electronica: [-16.5, 0, 4.3] } as Record<ProductId, V3>,
  producers: {
    'productor-panaderia': [-9.5, 0, -5.2],
    'productor-textil': [-9.5, 0, -0.3],
    'productor-electronica': [-9.8, 0, 3.9],
  } as Record<string, V3>,
  distribuidor: [2.6, 0, -1.2] as V3,
  comprador: [12.8, 0, 1.2] as V3,
  logs: [13.4, 0, 7.6] as V3,
};
const LABEL_H: Record<string, number> = {
  'productor-panaderia': 5.1,
  'productor-textil': 4.5,
  'productor-electronica': 3.4,
  distribuidor: 4.2,
  comprador: 3.4,
};

interface Anim {
  t: number;
  dur: number;
  update: (k: number) => void;
  done?: () => void;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private anims: Anim[] = [];
  private clock = new THREE.Clock();
  private labelLayer: HTMLDivElement;
  private labels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private roleLabels = new Map<SeatRole, HTMLDivElement>();
  private windmillHub!: THREE.Group;
  private windmillSpeed = 0.4;
  private smoke: THREE.Mesh[] = [];
  private smokeLevel = 0.6;
  private leds: THREE.MeshStandardMaterial;
  private ledLevel = 0.5;
  private links = new Map<SeatRole, THREE.LineDashedMaterial>();
  private bulbs = new Map<SeatRole, THREE.Mesh>();
  private alerts = new Map<SeatRole, THREE.Mesh>();
  private parkedTrucks: THREE.Group[] = [];
  private histBars: THREE.Mesh[] = [];
  private globe!: THREE.Mesh;
  private curves: Record<string, THREE.Curve<THREE.Vector3>> = {};
  private raf = 0;
  private fpsAcc = { frames: 0, time: 0 };
  quality: 'alta' | 'baja' = 'alta';
  onFps?: (fps: number) => void;
  private lowFpsTime = 0;
  onAutoLowQuality?: () => void;
  private initialCam = new THREE.Vector3(0, 33, 33);

  constructor(private container: HTMLElement, quality: 'alta' | 'baja') {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', 'Vista 3D de la cadena de suministro');
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'label-layer';
    container.appendChild(this.labelLayer);

    this.camera = new THREE.PerspectiveCamera(38, container.clientWidth / container.clientHeight, 0.1, 300);
    this.camera.position.copy(this.fitCam());
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, -2.2, -0.5);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2.25;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 130;
    this.controls.enablePan = true;
    this.controls.update();

    // cielo
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 256;
    const g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, C.skyTop);
    gr.addColorStop(1, C.skyBottom);
    g.fillStyle = gr;
    g.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = t;

    this.scene.add(new THREE.HemisphereLight(0xf3f6ff, 0xd98a3a, 1.1));
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    this.sun.position.set(-18, 30, 14);
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -32, right: 32, top: 24, bottom: -24, near: 1, far: 90 });
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun);

    this.leds = new THREE.MeshStandardMaterial({ color: '#9fe0ff', emissive: '#26c6f0', emissiveIntensity: 0.5, flatShading: true });
    this.build();
    this.setQuality(quality);
    window.addEventListener('resize', this.onResize);
    this.loop();
  }

  // ---------- utilidades ----------
  private mat(c: string) {
    let m = this.mats.get(c);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: c, flatShading: true, roughness: 0.85 });
      this.mats.set(c, m);
    }
    return m;
  }
  private add(geo: THREE.BufferGeometry, color: string | THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.scene) {
    const m = new THREE.Mesh(geo, typeof color === 'string' ? this.mat(color) : color);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  private box(w: number, h: number, d: number, c: string, x: number, y: number, z: number, p?: THREE.Object3D) {
    return this.add(new THREE.BoxGeometry(w, h, d), c, x, y + h / 2, z, p);
  }

  setQuality(q: 'alta' | 'baja') {
    this.quality = q;
    this.renderer.setPixelRatio(q === 'alta' ? Math.min(2, window.devicePixelRatio) : 1);
    this.renderer.shadowMap.enabled = q === 'alta';
    this.sun.castShadow = q === 'alta';
    this.mats.forEach((m) => (m.needsUpdate = true));
    this.smoke.forEach((s) => (s.visible = q === 'alta'));
  }

  /** Aleja la cámara en pantallas estrechas (móvil vertical) para que quepa el mundo. */
  private fitCam() {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight);
    return this.initialCam.clone().multiplyScalar(Math.max(1, 1.45 / aspect));
  }

  resetView() {
    this.camera.position.copy(this.fitCam());
    this.controls.target.set(0, -2.2, -0.5);
    this.controls.update();
  }

  private onResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  // ---------- construcción del mundo ----------
  private build() {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const jitter = (geo: THREE.BufferGeometry, a: number) => {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        p.setX(i, p.getX(i) + (rnd() - 0.5) * a);
        p.setZ(i, p.getZ(i) + (rnd() - 0.5) * a);
      }
      geo.computeVertexNormals();
      return geo;
    };

    // terreno con lago hundido
    const GW = 48,
      GD = 30;
    const shape = new THREE.Shape();
    shape.moveTo(-GW / 2, -GD / 2);
    shape.lineTo(GW / 2, -GD / 2);
    shape.lineTo(GW / 2, GD / 2);
    shape.lineTo(-GW / 2, GD / 2);
    shape.lineTo(-GW / 2, -GD / 2);
    const lakePts: [number, number][] = [[-9, 6], [-4.5, 5.2], [0.5, 5.6], [2.2, 8.2], [1.5, 11.3], [-5, 11.8], [-10, 11], [-11, 8.5]];
    const hole = new THREE.Path();
    hole.moveTo(...lakePts[0]);
    lakePts.slice(1).forEach((p) => hole.lineTo(...p));
    hole.lineTo(...lakePts[0]);
    shape.holes.push(hole);
    const gGeo = new THREE.ExtrudeGeometry(shape, { depth: 2.2, bevelEnabled: false });
    gGeo.rotateX(Math.PI / 2);
    const ground = this.add(gGeo, C.terrain);
    ground.castShadow = false;
    const wShape = new THREE.Shape();
    wShape.moveTo(...lakePts[0]);
    lakePts.slice(1).forEach((p) => wShape.lineTo(...p));
    const wGeo = new THREE.ShapeGeometry(wShape);
    wGeo.rotateX(Math.PI / 2);
    const water = new THREE.Mesh(
      wGeo,
      new THREE.MeshStandardMaterial({ color: C.water, roughness: 0.25, metalness: 0.1, side: THREE.DoubleSide, flatShading: true }),
    );
    water.position.y = -0.9;
    water.receiveShadow = true;
    this.scene.add(water);

    // montañas y rocas
    const mountain = ([x, z, r, h]: readonly [number, number, number, number]) => {
      this.add(jitter(new THREE.ConeGeometry(r, h, 6, 3), r * 0.12), C.mountain, x, h / 2, z);
      this.add(new THREE.ConeGeometry(r * 0.32, h * 0.32, 6), C.snow, x, h - h * 0.16 + 0.02, z);
    };
    ([[-19, -13.3, 4.5, 6.5], [-12.5, -13.2, 3.8, 5], [-5.5, -13.6, 4.6, 7], [6.5, -13.5, 4, 5.5], [13, -13.3, 4.6, 6.8], [19.5, -12.8, 3.5, 4.5]] as const).forEach(
      mountain,
    );
    const rock = ([x, z, s]: readonly [number, number, number]) => this.add(new THREE.DodecahedronGeometry(s, 0), C.rock, x, s * 0.6, z);
    ([[-21, -9, 1.4], [21, -8.5, 1.6], [17, -10.5, 1.2], [-17, -10, 1.1], [-2, 7, 0.5], [3.2, 6.2, 0.45], [7.5, 11, 0.5], [-15.5, 7.5, 0.5], [19, -1, 0.5]] as const).forEach(
      rock,
    );

    // árboles instanciados (pocas draw calls)
    const trees: [number, number, number][] = [
      [-20, -7, 1], [-21, -2, 0.9], [-20.5, 3, 1.1], [-21, 8, 1], [-18, 9.8, 0.9], [-15, 10, 1.2], [-13, 8.2, 0.8], [-6, -9.8, 1],
      [-12.5, -9, 1.1], [4.5, -9.5, 0.9], [8, -8, 1.1], [10, -9.8, 1], [18.5, -6, 1.2], [20.5, -3, 0.9], [20, 4, 1], [19, 9, 1.1],
      [17, 11.5, 0.9], [8.5, 10.8, 1], [5.5, 9, 1.2], [4.4, 12.5, 0.9], [-12.5, 12.5, 1], [-1, 13.4, 0.8], [-4.6, -2.6, 0.7],
      [-4.3, 6.7, 0.6], [6.5, 6.8, 0.8], [9.5, 6.2, 0.9], [-13.5, 2.1, 0.6], [-13.4, -3, 0.6], [8.6, -5.8, 0.7],
    ];
    const parts: [THREE.BufferGeometry, string, number][] = [
      [new THREE.CylinderGeometry(0.12, 0.16, 0.6, 5), C.trunk, 0.3],
      [new THREE.ConeGeometry(0.75, 1.1, 6), C.tree, 1.0],
      [new THREE.ConeGeometry(0.6, 0.95, 6), C.tree, 1.5],
      [new THREE.ConeGeometry(0.42, 0.8, 6), C.tree, 1.95],
    ];
    const m4 = new THREE.Matrix4();
    for (const [geo, col, y] of parts) {
      const im = new THREE.InstancedMesh(geo, this.mat(col), trees.length);
      trees.forEach(([x, z, s], i) => {
        m4.compose(new THREE.Vector3(x, y * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
        im.setMatrixAt(i, m4);
        if (col === C.tree && i % 4 === 0) im.setColorAt(i, new THREE.Color(C.treeLight));
      });
      im.castShadow = true;
      im.receiveShadow = true;
      this.scene.add(im);
    }

    // carreteras
    const road = (x1: number, z1: number, x2: number, z2: number, w = 1.1) => {
      const L = Math.hypot(x2 - x1, z2 - z1);
      const m = this.box(L, 0.04, w, C.road, (x1 + x2) / 2, 0, (z1 + z2) / 2);
      m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      m.castShadow = false;
    };
    road(-7, 1.5, 1, 1.4);
    road(4.6, 1.4, 11, 2.4);
    road(1, 1.4, 4.6, 1.4);
    road(-14.6, 1.5, -7, 1.5, 0.8);

    this.buildSuppliers();
    this.buildProducers();
    this.buildDistributor();
    this.buildMarket();
    this.buildHost();
    this.buildLogs();
    this.buildFlows();
    this.buildLabels();
  }

  private robot(x: number, z: number, rot = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    this.scene.add(g);
    this.box(0.5, 0.55, 0.38, '#e9edf3', 0, 0.18, 0, g);
    this.box(0.12, 0.18, 0.12, '#7d8796', -0.14, 0, 0, g);
    this.box(0.12, 0.18, 0.12, '#7d8796', 0.14, 0, 0, g);
    this.box(0.42, 0.34, 0.36, '#f6f8fb', 0, 0.76, 0, g);
    this.add(new THREE.BoxGeometry(0.3, 0.08, 0.02), C.realtime, 0, 0.95, 0.19, g);
    this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 4), '#7d8796', 0, 1.2, 0, g);
    this.add(new THREE.IcosahedronGeometry(0.07, 0), '#ff5a5a', 0, 1.32, 0, g);
    return g;
  }

  private buildSuppliers() {
    const [wx, , wz] = ANCHORS.suppliers.pan;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) this.box(0.5, 0.35 + ((i + j) % 2) * 0.1, 0.5, '#f7d35c', wx - 1 + i * 0.65, 0, wz - 0.7 + j * 0.65);
    this.add(new THREE.CylinderGeometry(0.55, 0.55, 2.2, 8), '#f3efe6', wx + 2.1, 1.1, wz);
    this.add(new THREE.ConeGeometry(0.62, 0.6, 8), '#c0603a', wx + 2.1, 2.5, wz);
    const [cx, , cz] = ANCHORS.suppliers.textil;
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        this.box(0.12, 0.4, 0.12, '#6aa84f', cx - 1 + i * 0.65, 0, cz - 0.7 + j * 0.65);
        this.add(new THREE.IcosahedronGeometry(0.22, 0), '#ffffff', cx - 1 + i * 0.65, 0.5, cz - 0.7 + j * 0.65);
      }
    this.box(1.2, 0.9, 1, '#b98a5a', cx + 2.1, 0, cz);
    this.add(new THREE.ConeGeometry(0.9, 0.6, 4), '#8c5a3a', cx + 2.1, 1.2, cz).rotation.y = Math.PI / 4;
    const [ex, , ez] = ANCHORS.suppliers.electronica;
    this.box(2.4, 1.2, 1.6, '#9aa7b8', ex, 0, ez);
    this.box(2.4, 0.08, 1.6, '#3b8f5a', ex, 1.2, ez);
    for (let i = 0; i < 3; i++) this.box(0.4, 0.12, 0.4, '#20262e', ex - 0.8 + i * 0.8, 1.28, ez);
    this.robot(-19.6, -4.8, 0.6);
    this.robot(-19.6, 0.2, 0.6);
    this.robot(-19.2, 5.2, 0.6);
  }

  private buildProducers() {
    // Panadería: molino
    const [mx, , mz] = ANCHORS.producers['productor-panaderia'];
    const g = new THREE.Group();
    g.position.set(mx, 0, mz);
    this.scene.add(g);
    this.add(new THREE.CylinderGeometry(0.9, 1.25, 3.2, 8), '#f7efe2', 0, 1.6, 0, g);
    this.add(new THREE.ConeGeometry(1.15, 1.2, 8), '#c46b3c', 0, 3.8, 0, g);
    this.box(0.5, 0.8, 0.1, '#7a4a2a', 0, 0, 1.2, g);
    this.windmillHub = new THREE.Group();
    this.windmillHub.position.set(0, 3.4, 1.05);
    g.add(this.windmillHub);
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 2;
      this.windmillHub.add(arm);
      this.add(new THREE.BoxGeometry(0.12, 2.4, 0.06), '#8c5a3a', 0, 1.2, 0, arm);
      this.add(new THREE.BoxGeometry(0.6, 1.8, 0.04), '#f39a3a', 0.3, 1.4, 0, arm);
    }
    this.box(1.6, 1, 1.3, '#f3d9b1', 1.9, 0, 0.4, g);
    this.add(new THREE.ConeGeometry(1.2, 0.7, 4), '#c46b3c', 1.9, 1.35, 0.4, g).rotation.y = Math.PI / 4;

    // Textil
    const [tx, , tz] = ANCHORS.producers['productor-textil'];
    this.box(3.6, 1.5, 2.2, '#e7d6c4', tx, 0, tz);
    for (let i = 0; i < 4; i++) {
      const prism = new THREE.CylinderGeometry(0.62, 0.62, 2.2, 3);
      prism.rotateX(Math.PI / 2);
      this.add(prism, '#b0566b', tx - 1.35 + i * 0.9, 1.8, tz).rotation.z = Math.PI / 2;
    }
    this.add(new THREE.CylinderGeometry(0.22, 0.3, 2.8, 8), '#a54a3c', tx + 1.5, 2.2, tz - 0.7);
    const smokeMat = new THREE.MeshStandardMaterial({ color: '#e9eef5', flatShading: true, transparent: true, opacity: 0.9 });
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.35, 0), smokeMat);
      s.userData.phase = i / 4;
      s.userData.base = new THREE.Vector3(tx + 1.5, 3.7, tz - 0.7);
      this.scene.add(s);
      this.smoke.push(s);
    }
    for (let i = 0; i < 3; i++) this.box(0.55, 0.5, 0.05, '#7cc4f2', tx - 1.2 + i * 1.1, 0.4, tz + 1.11);

    // Electrónica
    const [ex, , ez] = ANCHORS.producers['productor-electronica'];
    this.box(3, 1.8, 2.2, '#4d6fa8', ex, 0, ez);
    this.box(3, 0.1, 2.2, '#2f9e62', ex, 1.8, ez);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) this.box(0.45, 0.12, 0.45, '#1b2230', ex - 0.9 + i * 0.9, 1.9, ez - 0.45 + j * 0.9);
    this.add(new THREE.CylinderGeometry(0.04, 0.04, 1.6, 4), '#c5ccd6', ex + 1.2, 2.7, ez - 0.8);
    this.add(new THREE.IcosahedronGeometry(0.12, 0), '#ff5a5a', ex + 1.2, 3.55, ez - 0.8);
    for (let i = 0; i < 3; i++) {
      const w = this.add(new THREE.BoxGeometry(0.6, 0.45, 0.05), this.leds, ex - 1 + i * 1, 0.83, ez + 1.11);
      w.castShadow = false;
    }
    this.robot(-6.8, -6.2, -0.4);
    this.robot(-6.9, -1.4, -0.4);
    this.robot(-7.2, 2.6, -0.4);
  }

  private truck(cargo: string) {
    const g = new THREE.Group();
    this.box(1.6, 0.95, 0.9, cargo, -0.3, 0.28, 0, g);
    this.box(0.6, 0.75, 0.88, '#e9edf3', 0.85, 0.28, 0, g);
    this.box(0.05, 0.3, 0.7, '#7fd0ff', 1.16, 0.65, 0, g);
    for (const [a, b] of [[-0.75, 0.45], [-0.75, -0.45], [0.75, 0.45], [0.75, -0.45]]) {
      this.add(new THREE.CylinderGeometry(0.18, 0.18, 0.12, 8), '#2b2f36', a, 0.18, b, g).rotation.x = Math.PI / 2;
    }
    this.scene.add(g);
    return g;
  }

  private buildDistributor() {
    const [x, , z] = ANCHORS.distribuidor;
    this.box(4.6, 2, 3.2, '#d9dee6', x, 0, z);
    const roof = new THREE.CylinderGeometry(1.9, 1.9, 4.6, 3);
    roof.rotateZ(Math.PI / 2);
    this.add(roof, '#5b7fbf', x, 2.45, z).scale.set(1, 0.45, 1);
    for (let i = 0; i < 3; i++) this.box(0.9, 1.2, 0.06, '#8d97a6', x - 1.4 + i * 1.4, 0, z + 1.62);
    this.box(4.6, 0.3, 0.8, '#b9c0cb', x, 0, z + 2);
    // flota aparcada (se muestra según nº de camiones)
    const colors = ['#f39a3a', '#4d9bd8', '#f7d35c', '#2f9e62', '#b0566b', '#8a6ad8'];
    for (let i = 0; i < 6; i++) {
      const t = this.truck(colors[i]);
      t.position.set(x - 2.2 + (i % 3) * 2.2, 0, z - 3.2 - Math.floor(i / 3) * 1.3);
      t.scale.setScalar(0.8);
      this.parkedTrucks.push(t);
    }
    this.robot(5.6, -3.3, -0.3);
  }

  private buildMarket() {
    const house = (x: number, z: number, c = '#f7efe2', rc = '#c46b3c', s = 1) => {
      this.box(1.2 * s, 1 * s, 1.1 * s, c, x, 0, z);
      this.add(new THREE.ConeGeometry(1.05 * s, 0.8 * s, 4), rc, x, 1 * s + 0.4 * s, z).rotation.y = Math.PI / 4;
    };
    const stall = (x: number, z: number, c: string) => {
      this.box(1.2, 0.6, 0.7, '#c99a63', x, 0, z);
      for (let i = 0; i < 4; i++) this.box(0.3, 0.06, 0.9, i % 2 ? '#ffffff' : c, x - 0.45 + i * 0.3, 1.25, z);
      for (const [a, b] of [[-0.55, -0.3], [0.55, -0.3], [-0.55, 0.3], [0.55, 0.3]]) this.box(0.06, 1.25, 0.06, '#7a4a2a', x + a, 0, z + b);
    };
    stall(11.2, 1.2, '#e0533c');
    stall(12.8, 1.2, '#3c8fe0');
    stall(14.4, 1.2, '#2f9e62');
    house(11, -2.4);
    house(13, -2.8, '#ffe3b8', '#a54a3c');
    house(15, -2.2, '#f3d9b1', '#5b7fbf');
    house(16.6, 0.4, '#f7efe2', '#c46b3c', 0.9);
    house(9.6, -4.6, '#ffe3b8', '#a54a3c', 0.85);
    for (const [x, z, c] of [[11.6, 2.6, '#e0533c'], [12.6, 2.9, '#5b7fbf'], [13.6, 2.5, '#2f9e62']] as const) {
      this.add(new THREE.CylinderGeometry(0.16, 0.22, 0.6, 6), c, x, 0.3, z);
      this.add(new THREE.IcosahedronGeometry(0.17, 0), '#f3d0a8', x, 0.78, z);
    }
    this.robot(16.4, 2.6, -0.6);
  }

  private buildHost() {
    const [x, , z] = ANCHORS.host;
    const mesa = new THREE.CylinderGeometry(3.2, 3.8, 1.6, 7);
    this.add(mesa, C.mountain, x, 0.8, z);
    this.add(new THREE.CylinderGeometry(0.55, 0.75, 3.4, 8), '#f3f6fb', x, 3.3, z);
    this.add(new THREE.CylinderGeometry(1.25, 1.0, 0.9, 8), C.host, x, 5.3, z);
    this.add(new THREE.CylinderGeometry(1.3, 1.3, 0.18, 8), '#f3f6fb', x, 5.85, z);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(1.24, 1.04, 0.4, 8, 1, true),
      new THREE.MeshStandardMaterial({ color: '#7fe3ff', emissive: '#3fb6e0', emissiveIntensity: 0.6, flatShading: true }),
    );
    band.position.set(x, 5.35, z);
    this.scene.add(band);
    const dish = this.add(new THREE.SphereGeometry(0.7, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2.6), '#e9edf3', x - 0.4, 6.6, z);
    dish.rotation.set(-0.9, 0, 0.4);
    // pantalla Monte Carlo
    const scr = new THREE.Group();
    scr.position.set(x + 4.6, 4.2, z + 0.3);
    scr.rotation.y = -0.35;
    this.scene.add(scr);
    scr.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 2, 0.08),
        new THREE.MeshStandardMaterial({ color: '#18304d', emissive: '#0d2a48', emissiveIntensity: 0.8, transparent: true, opacity: 0.9 }),
      ),
    );
    const barMat = new THREE.MeshStandardMaterial({ color: '#7fe3ff', emissive: '#26c6f0', emissiveIntensity: 0.9 });
    const init = [0.15, 0.3, 0.55, 0.85, 1, 0.9, 0.65, 0.4, 0.22, 0.1, 0.05, 0.02];
    init.forEach((v, i) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1, 0.06), barMat);
      b.position.set(-1.35 + i * 0.245, -0.8, 0.06);
      b.scale.y = 0.01 + 1.5 * v;
      b.position.y = -0.8 + b.scale.y / 2;
      scr.add(b);
      this.histBars.push(b);
    });
    this.add(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 4), '#7d8796', x + 4.6, 1.6, z + 0.3);
    // globo API + bandera
    this.globe = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ color: C.api, flatShading: true, emissive: '#4b2f9e', emissiveIntensity: 0.35 }),
    );
    this.globe.position.set(x - 6.5, 6.0, z - 0.6);
    this.scene.add(this.globe);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.45, 0.05, 4, 24),
      new THREE.MeshStandardMaterial({ color: '#e5dbff', emissive: '#b9a3ff', emissiveIntensity: 0.6 }),
    );
    ring.position.copy(this.globe.position);
    ring.rotation.x = 1.2;
    this.scene.add(ring);
    const flag = new THREE.Group();
    flag.position.set(x - 5.95, 6.8, z - 0.1);
    this.scene.add(flag);
    this.add(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4), '#7d8796', 0, 0.45, 0, flag);
    this.box(0.6, 0.13, 0.03, '#c60b1e', 0.32, 0.62, 0, flag);
    this.box(0.6, 0.14, 0.03, '#ffc400', 0.32, 0.75, 0, flag);
    this.box(0.6, 0.13, 0.03, '#c60b1e', 0.32, 0.89, 0, flag);
  }

  private buildLogs() {
    const [x, , z] = ANCHORS.logs;
    this.box(2.2, 1.4, 1.6, C.logs, x, 0, z);
    this.box(2.3, 0.15, 1.7, '#3d444d', x, 1.4, z);
    for (let i = 0; i < 3; i++) this.box(1.6, 0.06, 0.05, '#8b949e', x, 0.35 + i * 0.4, z + 0.81);
    for (let i = 0; i < 3; i++) {
      const d = this.add(new THREE.BoxGeometry(0.6, 0.8, 0.04), '#ffffff', x - 1.6 - i * 0.75, 1.8 + i * 0.35, z + 0.5 - i * 0.15);
      d.rotation.set(-0.2, 0.3, 0.15 * i);
    }
    const orb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.7, 0),
      new THREE.MeshStandardMaterial({ color: '#d97757', emissive: '#d97757', emissiveIntensity: 0.45, flatShading: true }),
    );
    orb.position.set(x + 2.6, 2.4, z - 0.2);
    this.scene.add(orb);
    this.add(new THREE.CylinderGeometry(0.08, 0.12, 1.7, 6), '#c5ccd6', x + 2.6, 0.85, z - 0.2);
  }

  private flow(name: string, pts: V3[], color: string, r = 0.07, opacity = 0.55) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const mat = new THREE.MeshStandardMaterial({ color, flatShading: true, transparent: true, opacity, emissive: color, emissiveIntensity: 0.15 });
    this.scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 60, r, 5), mat));
    const p = curve.getPointAt(0.5);
    const tg = curve.getTangentAt(0.5);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 3, r * 7, 6), mat);
    cone.position.copy(p);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tg);
    this.scene.add(cone);
    this.curves[name] = curve;
  }

  private buildFlows() {
    this.flow('raw-pan', [[-15.2, 0.5, -5.5], [-13, 1.2, -5.6], [-11.4, 0.5, -5.3]], C.raw);
    this.flow('raw-textil', [[-15.2, 0.5, -0.5], [-13, 1.2, -0.4], [-11.6, 0.5, -0.3]], C.raw);
    this.flow('raw-electronica', [[-15.1, 0.5, 4.3], [-13, 1.2, 4.1], [-11.6, 0.5, 3.9]], C.raw);
    this.flow('prod-pan', [[-7.2, 0.5, -4.8], [-3, 1.6, -3.2], [0.1, 0.6, -1.6]], C.product, 0.08);
    this.flow('prod-textil', [[-7.4, 0.5, -0.2], [-3, 1.4, -0.4], [0.1, 0.6, -0.9]], C.product, 0.08);
    this.flow('prod-electronica', [[-8, 0.5, 3.6], [-4, 1.4, 2.8], [0.2, 0.6, 0.2]], C.product, 0.08);
    this.flow('money-buyer', [[10.2, 0.3, 2.9], [7.5, 0.9, 3.6], [5, 0.3, 1.9]], C.money, 0.05);
    this.flow('money-prod', [[0, 0.3, 1.8], [-4, 0.9, 4.9], [-8, 0.3, 5.6]], C.money, 0.05);
    this.flow('money-sup', [[-11.8, 0.3, -6.6], [-13.4, 0.8, -7.2], [-15.2, 0.3, -6.9]], C.money, 0.05);
    this.flow('api', [[-5.6, 6.0, -7.6], [-3, 7.2, -7.4], [-1.1, 5.6, -7.2]], C.api, 0.06, 0.8);
    // ruta de camiones (a nivel de carretera)
    this.curves['truck'] = new THREE.CatmullRomCurve3([
      new THREE.Vector3(3.6, 0, 1.4),
      new THREE.Vector3(6.5, 0, 1.7),
      new THREE.Vector3(9, 0, 2.1),
      new THREE.Vector3(10.8, 0, 2.35),
    ]);
    // enlaces anfitrión ↔ roles
    const H0 = new THREE.Vector3(0, 6.3, -7.2);
    const targets: Record<SeatRole, V3> = {
      'productor-panaderia': [-9.5, 4.6, -5.2],
      'productor-textil': [-9.5, 4.2, -0.3],
      'productor-electronica': [-9.8, 3.6, 3.9],
      distribuidor: [2.6, 3.2, -1.2],
      comprador: [12.8, 2, 1.2],
    };
    for (const role of SEAT_ROLES) {
      const b = new THREE.Vector3(...targets[role]);
      const mid = H0.clone().add(b).multiplyScalar(0.5);
      mid.y = Math.max(H0.y, b.y) + 3;
      const curve = new THREE.QuadraticBezierCurve3(H0, mid, b);
      const mat = new THREE.LineDashedMaterial({ color: C.botLink, dashSize: 0.35, gapSize: 0.22 });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(50)), mat);
      line.computeLineDistances();
      this.scene.add(line);
      this.links.set(role, mat);
      // bombilla (propuesta pendiente) y alerta (rotura/avería)
      const bulb = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.45, 0),
        new THREE.MeshStandardMaterial({ color: C.bulb, emissive: C.bulb, emissiveIntensity: 0.8, flatShading: true }),
      );
      bulb.position.set(b.x + 0.9, b.y + 1.6, b.z);
      bulb.visible = false;
      this.scene.add(bulb);
      this.bulbs.set(role, bulb);
      const al = new THREE.Mesh(
        new THREE.TetrahedronGeometry(0.45, 0),
        new THREE.MeshStandardMaterial({ color: C.alert, emissive: C.alert, emissiveIntensity: 0.7, flatShading: true }),
      );
      al.position.set(b.x - 0.9, b.y + 1.4, b.z);
      al.visible = false;
      this.scene.add(al);
      this.alerts.set(role, al);
    }
  }

  private buildLabels() {
    const mk = (pos: V3, html: string, cls: string) => {
      const el = document.createElement('div');
      el.className = `wlabel ${cls}`;
      el.innerHTML = html;
      this.labelLayer.appendChild(el);
      this.labels.push({ el, pos: new THREE.Vector3(...pos) });
      return el;
    };
    mk([0, 8.6, -7.2], '<b>ANFITRIÓN</b><small>servidor de la sala</small>', 'host');
    mk([-6.5, 7.6, -7.8], '<b>API métricas</b><small>Banco Mundial + Eurostat · ES</small>', 'api');
    mk([4.6, 5.8, -6.9], '<b>Monte Carlo</b>', 'host');
    mk([-17.3, 2.9, -5.5], '<b>Harina</b><small>proveedores 🤖</small>', 'sup');
    mk([-17.3, 1.8, -0.5], '<b>Algodón</b><small>proveedores 🤖</small>', 'sup');
    mk([-16.5, 2.0, 4.3], '<b>Componentes</b><small>proveedores 🤖</small>', 'sup');
    mk([13.4, 2.2, 8.6], '<b>Bitácoras → /logs</b>', 'logs');
    for (const role of SEAT_ROLES) {
      const p = role === 'distribuidor' ? ANCHORS.distribuidor : role === 'comprador' ? ANCHORS.comprador : ANCHORS.producers[role];
      const el = mk([p[0], LABEL_H[role], role === 'comprador' ? p[2] - 2.6 : p[2]], `<b>${ROLE_LABEL[role]}</b>`, 'role');
      el.dataset.role = role;
      this.roleLabels.set(role, el);
    }
  }

  // ---------- actualización desde el estado ----------
  setSeats(seats: Seats, myRole?: SeatRole) {
    for (const role of SEAT_ROLES) {
      const s = seats[role];
      const human = s.controller === 'humano' && s.connected !== false;
      this.links.get(role)!.color.set(human ? C.realtime : C.botLink);
      const el = this.roleLabels.get(role)!;
      el.classList.toggle('mine', role === myRole);
      el.dataset.who = s.controller === 'humano' ? `👤 ${s.alias ?? ''}${s.connected === false ? ' (desconectado)' : ''}` : '🤖 bot';
    }
  }

  setPendingProposals(roles: SeatRole[]) {
    for (const [r, b] of this.bulbs) b.visible = roles.includes(r);
  }

  setHistogram(values: number[]) {
    const max = Math.max(1, ...values);
    this.histBars.forEach((b, i) => {
      const v = (values[i] ?? 0) / max;
      b.scale.y = 0.01 + 1.5 * v;
      b.position.y = -0.8 + b.scale.y / 2;
    });
  }

  update(state: SimState, kpis: AllKpis, events: SimEvent[], tickMs: number) {
    const dur = Math.max(300, tickMs * 0.85) / 1000;
    // producción → giro del molino, humo, LEDs
    this.windmillSpeed = 0.3 + 4 * state.producers['productor-panaderia'].todayUtil;
    this.smokeLevel = state.producers['productor-textil'].todayUtil;
    this.ledLevel = state.producers['productor-electronica'].todayUtil;
    // flota visible
    this.parkedTrucks.forEach((t, i) => (t.visible = i < state.distributor.params.camiones));
    // alertas
    const alertRoles = new Set<SeatRole>();
    for (const e of events) {
      if (e.type === 'averia' || e.type === 'rotura-stock' || e.type === 'entrega-tardia') {
        if (e.role === 'distribuidor') {
          alertRoles.add('distribuidor');
          if (e.type === 'entrega-tardia' || e.type === 'rotura-stock') alertRoles.add('comprador');
        } else if (e.role in ANCHORS.producers) alertRoles.add(e.role as SeatRole);
      }
    }
    for (const [r, a] of this.alerts) a.visible = alertRoles.has(r);
    // etiquetas con KPI
    for (const role of SEAT_ROLES) {
      const el = this.roleLabels.get(role)!;
      const score =
        role === 'distribuidor' ? kpis.distributor.score : role === 'comprador' ? kpis.buyer.score : kpis.producers[role].score;
      const extra =
        role === 'distribuidor'
          ? `OTIF ${(kpis.distributor.otif * 100).toFixed(0)} %`
          : role === 'comprador'
            ? `Satisfacción ${(kpis.buyer.satisfaction * 100).toFixed(0)} %`
            : `OEE ${(kpis.producers[role].oee * 100).toFixed(0)} %`;
      el.innerHTML = `<b>${ROLE_LABEL[role]}</b><small>${el.dataset.who ?? ''}</small><span class="kpi">${score.toFixed(0)} pts · ${extra}</span>${alertRoles.has(role) ? '<span class="alert" title="Incidencia">⚠</span>' : ''}`;
    }
    // movimientos ligados a eventos
    let rawCount = 0,
      prodCount = 0;
    for (const e of events) {
      const data = e.data as Record<string, unknown>;
      if (data.flow === 'materia-prima' && rawCount < 6) {
        rawCount++;
        this.sendCrate(`raw-${data.product as ProductId}`, '#f7d35c', dur);
      } else if (data.flow === 'producto' && prodCount < 6) {
        prodCount++;
        this.sendCrate(`prod-${data.product as ProductId}`, PRODUCTS[data.product as ProductId].color, dur);
      } else if (data.flow === 'despacho') {
        const per = (data.perProduct ?? {}) as Record<string, number>;
        const trucks = Math.min(6, Number(data.trucks) || 1);
        const prods = PRODUCT_IDS.filter((p) => (per[p] ?? 0) > 0);
        for (let i = 0; i < trucks; i++) this.sendTruck(PRODUCTS[prods[i % Math.max(1, prods.length)] ?? 'pan'].color, dur, i * 0.12);
      } else if (data.flow === 'pago-comprador') this.sendCoin('money-buyer', dur);
      else if (data.flow === 'pago-productor') this.sendCoin('money-prod', dur);
      else if (data.flow === 'pago-proveedor') this.sendCoin('money-sup', dur);
    }
  }

  private sendCrate(curveName: string, color: string, dur: number) {
    const curve = this.curves[curveName];
    if (!curve) return;
    const m = this.add(new THREE.BoxGeometry(0.45, 0.45, 0.45), color);
    this.animate(m, curve, dur, 0.15);
  }
  private sendCoin(curveName: string, dur: number) {
    const curve = this.curves[curveName];
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 0.06, 10),
      new THREE.MeshStandardMaterial({ color: '#ffd23f', emissive: '#c9a400', emissiveIntensity: 0.4, flatShading: true }),
    );
    m.rotation.x = Math.PI / 2;
    this.scene.add(m);
    this.animate(m, curve, dur, 0.3, true);
  }
  private sendTruck(color: string, dur: number, delay: number) {
    const curve = this.curves['truck'];
    const t = this.truck(color);
    t.scale.setScalar(0.75);
    const total = dur;
    let elapsed = -delay * total;
    this.anims.push({
      t: 0,
      dur: total * (1 + delay),
      update: (k) => {
        elapsed = k * total * (1 + delay) - delay * total;
        const kk = Math.min(1, Math.max(0, elapsed / total));
        // ida (0–0.55), descarga, vuelta (0.65–1)
        const u = kk < 0.55 ? kk / 0.55 : kk < 0.65 ? 1 : 1 - (kk - 0.65) / 0.35;
        const p = curve.getPointAt(Math.min(1, Math.max(0, u)));
        const tg = curve.getTangentAt(Math.min(1, Math.max(0, u)));
        t.position.copy(p);
        t.position.z += kk < 0.6 ? 0.25 : -0.25;
        t.rotation.y = Math.atan2(-tg.z, tg.x) + (kk >= 0.6 ? Math.PI : 0);
        t.visible = elapsed >= 0;
      },
      done: () => this.dispose(t),
    });
  }

  private animate(obj: THREE.Object3D, curve: THREE.Curve<THREE.Vector3>, dur: number, lift: number, spin = false) {
    this.anims.push({
      t: 0,
      dur,
      update: (k) => {
        const p = curve.getPointAt(Math.min(1, k));
        obj.position.set(p.x, p.y + lift + Math.sin(k * Math.PI) * 0.4, p.z);
        if (spin) obj.rotation.z = k * 12;
      },
      done: () => this.dispose(obj),
    });
  }

  private dispose(obj: THREE.Object3D) {
    this.scene.remove(obj);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
  }

  // ---------- bucle de render ----------
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, this.clock.getDelta());
    const time = this.clock.elapsedTime;
    this.windmillHub.rotation.z -= dt * this.windmillSpeed;
    for (const s of this.smoke) {
      const k = (time * 0.35 + s.userData.phase) % 1;
      const base = s.userData.base as THREE.Vector3;
      s.position.set(base.x + k * 1.2, base.y + k * 1.8, base.z);
      s.scale.setScalar((0.5 + k) * (0.3 + this.smokeLevel));
      (s.material as THREE.MeshStandardMaterial).opacity = 0.9 * (1 - k) * (0.2 + this.smokeLevel);
    }
    this.leds.emissiveIntensity = 0.2 + this.ledLevel * (0.6 + 0.4 * Math.sin(time * 6));
    this.globe.rotation.y += dt * 0.3;
    for (const b of this.bulbs.values()) if (b.visible) b.position.y += Math.sin(time * 3) * 0.004;
    for (const a of this.alerts.values()) if (a.visible) a.rotation.y += dt * 2;
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.t += dt;
      a.update(Math.min(1, a.t / a.dur));
      if (a.t >= a.dur) {
        a.done?.();
        this.anims.splice(i, 1);
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
    // fps
    this.fpsAcc.frames++;
    this.fpsAcc.time += dt;
    if (this.fpsAcc.time >= 1) {
      const fps = this.fpsAcc.frames / this.fpsAcc.time;
      this.onFps?.(fps);
      if (this.quality === 'alta' && fps < 30) {
        this.lowFpsTime += this.fpsAcc.time;
        if (this.lowFpsTime >= 5) {
          this.setQuality('baja');
          this.onAutoLowQuality?.();
        }
      } else this.lowFpsTime = 0;
      this.fpsAcc = { frames: 0, time: 0 };
    }
  };

  private placeLabels() {
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    const v = new THREE.Vector3();
    for (const l of this.labels) {
      v.copy(l.pos).project(this.camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      l.el.style.display = vis ? '' : 'none';
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }
}
