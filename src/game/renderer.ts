import * as THREE from 'three';
import { BIOMES, COLORS, PHYSICS } from './constants';
import { getHangingRopeTail, getSocketWorldPos } from './physics';
import type {
  AimPreview,
  FlyingRopeArrow,
  FuelBottle,
  HangingRope,
  LegId,
  PlayPhase,
  RobotState,
  RockChunk,
  ThreadState,
  Vec2,
} from './types';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
}

/**
 * Reusable dynamic 3D tube mesh for an elastic spider-thread (zero per-frame allocations).
 */
class ElasticThreadMesh {
  public readonly group = new THREE.Group();
  private readonly tubeGeo: THREE.BufferGeometry;
  private readonly tubeMat: THREE.MeshStandardMaterial;
  private readonly tubeMesh: THREE.Mesh;
  private readonly anchorPad: THREE.Mesh;
  private readonly anchorPadMat: THREE.MeshStandardMaterial;
  private readonly segments = 20;
  private readonly radialSegments = 6;
  private readonly positions: Float32Array;
  private readonly activeColor = new THREE.Color(COLORS.ACTIVE_LEG);
  private readonly supportColor = new THREE.Color(COLORS.SUPPORT_LEG);
  private readonly mergedColor = new THREE.Color(COLORS.MERGED_ROPE);
  private readonly dangerColor = new THREE.Color(COLORS.DANGER_ROPE);
  private readonly workColor = new THREE.Color();

  constructor() {
    const ringVerts = this.radialSegments;
    const vertCount = (this.segments + 1) * ringVerts;
    this.positions = new Float32Array(vertCount * 3);

    const indices: number[] = [];
    for (let i = 0; i < this.segments; i++) {
      for (let j = 0; j < ringVerts; j++) {
        const nextJ = (j + 1) % ringVerts;
        const a = i * ringVerts + j;
        const b = (i + 1) * ringVerts + j;
        const c = (i + 1) * ringVerts + nextJ;
        const d = i * ringVerts + nextJ;
        indices.push(a, d, b, b, d, c);
      }
    }

    this.tubeGeo = new THREE.BufferGeometry();
    this.tubeGeo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.tubeGeo.setIndex(indices);

    this.tubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: COLORS.SUPPORT_LEG,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.1,
    });

    this.tubeMesh = new THREE.Mesh(this.tubeGeo, this.tubeMat);
    this.tubeMesh.frustumCulled = false;
    this.group.add(this.tubeMesh);

    // Sticky glowing anchor pad on rock
    const padGeo = new THREE.CylinderGeometry(0.24, 0.16, 0.14, 7);
    padGeo.rotateZ(Math.PI / 2);
    this.anchorPadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: COLORS.SUPPORT_LEG,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });
    this.anchorPad = new THREE.Mesh(padGeo, this.anchorPadMat);
    this.group.add(this.anchorPad);
  }

  public update(socket: Vec2, thread: ThreadState, isActive: boolean, time: number): void {
    if (thread.status === 'DETACHED') {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    const end =
      thread.status === 'ATTACHED' ? thread.anchor : thread.tipPos;

    const dx = end.x - socket.x;
    const dy = end.y - socket.y;
    const dist = Math.hypot(dx, dy);

    if (dist < 0.04) {
      this.tubeMesh.visible = false;
      this.anchorPad.visible = false;
      return;
    }

    this.tubeMesh.visible = true;
    this.anchorPad.visible = thread.status === 'ATTACHED';
    if (thread.status === 'ATTACHED') {
      this.anchorPad.position.set(end.x, end.y, 0.08);
      const normAngle = Math.atan2(thread.anchorNormal.y, thread.anchorNormal.x);
      this.anchorPad.rotation.z = normAngle;
      const pulse = 1 + Math.sin(time * 7) * 0.08;
      this.anchorPad.scale.setScalar(pulse);
    }

    // Sag when slack, thin & bright when stretched; fraying/merged ropes visibly thin & warn!
    const thick = thread.thicknessScale || 1.0;
    const mergeRatio = thread.isMerged
      ? Math.max(0, thread.mergeTimer / Math.max(0.1, thread.mergeMaxTime))
      : 1;
    const integrity = Math.max(0, Math.min(1, thread.integrity));
    const healthScale = 0.28 + 0.72 * Math.min(integrity, mergeRatio);

    let sag = 0;
    let radius = (isActive ? 0.068 : 0.054) * thick * healthScale;
    let glow = isActive ? 1.15 + Math.sin(time * 8) * 0.28 : 0.65;

    if (thread.status === 'ATTACHED') {
      if (thread.stretchRatio < 0.98) {
        const slack = Math.max(0, thread.restLength - dist);
        sag = Math.min(1.1, slack * 0.42);
      } else {
        const stretchOver = Math.max(0, thread.stretchRatio - 1);
        radius = Math.max(0.016, (isActive ? 0.068 : 0.054) * thick * healthScale - stretchOver * 0.032);
        glow = Math.min(2.2, (isActive ? 1.2 : 0.75) + stretchOver * 2.2);
      }
    } else if (thread.status === 'MISS_RETRACT') {
      radius = 0.034 * thick;
      glow = 0.45;
      sag = 0.25 * Math.sin(time * 36);
    } else {
      // SHOOTING zip
      radius = 0.072 * thick;
      glow = 1.65;
    }

    // Determine color: merged rope glows golden-amber -> flashing crimson; fraying rope warns crimson!
    if (thread.isMerged) {
      this.workColor.copy(this.mergedColor);
      if (mergeRatio < 0.45) {
        const urgency = 1 - mergeRatio / 0.45;
        const flash = 0.5 + 0.5 * Math.sin(time * (14 + urgency * 22));
        this.workColor.lerp(this.dangerColor, Math.min(1, urgency * 0.8 + flash * 0.45));
        glow = 1.2 + flash * 1.1;
      } else {
        glow = 1.2 + Math.sin(time * 10) * 0.25;
      }
    } else {
      this.workColor.copy(isActive ? this.activeColor : this.supportColor);
      if (integrity < 0.65) {
        const wear = 1 - integrity / 0.65;
        const flicker = thread.isAbrading ? 0.5 + 0.5 * Math.sin(time * 28) : 0.25;
        this.workColor.lerp(this.dangerColor, Math.min(1, wear * 0.75 + flicker * 0.35));
        glow = 1.1 + flicker * 0.85;
      }
    }

    this.tubeMat.emissiveIntensity = glow;
    this.tubeMat.emissive.copy(this.workColor);
    this.anchorPadMat.emissive.copy(this.workColor);
    this.anchorPadMat.emissiveIntensity = isActive || thread.isMerged ? 1.55 : 0.9;

    // Build curved spine points & extrude 3D tube rings
    const ringVerts = this.radialSegments;
    const posArr = this.positions;

    let prevX = socket.x;
    let prevY = socket.y;

    for (let i = 0; i <= this.segments; i++) {
      const t = i / this.segments;
      const px = socket.x + dx * t;
      const py = socket.y + dy * t - 4 * sag * t * (1 - t);
      const pz = 0.08 * (1 - Math.abs(t - 0.5) * 0.4);

      let tx: number;
      let ty: number;
      if (i === 0) {
        tx = dx;
        ty = dy - 4 * sag;
      } else {
        tx = px - prevX;
        ty = py - prevY;
      }
      const tlen = Math.hypot(tx, ty) || 1;
      tx /= tlen;
      ty /= tlen;

      // Perpendicular in XY plane
      const nx = -ty;
      const ny = tx;

      // Slight taper near tips
      const endTaper = i === 0 || i === this.segments ? 1.25 : 1.0;
      const r = radius * endTaper;

      for (let j = 0; j < ringVerts; j++) {
        const a = (j / ringVerts) * Math.PI * 2;
        const ca = Math.cos(a) * r;
        const sa = Math.sin(a) * r;
        const idx = (i * ringVerts + j) * 3;
        posArr[idx] = px + nx * ca;
        posArr[idx + 1] = py + ny * ca;
        posArr[idx + 2] = pz + sa;
      }

      prevX = px;
      prevY = py;
    }

    const posAttr = this.tubeGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.tubeGeo.computeVertexNormals();
  }
}

export class GameRenderer {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly ambientLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly robotLight: THREE.PointLight;
  private readonly fog: THREE.FogExp2;

  private readonly chunkMeshes = new Map<number, THREE.Group>();
  private readonly bottleMeshes = new Map<number, THREE.Group>();
  private readonly arrowMeshes = new Map<number, THREE.Group>();
  private readonly hangingRopeMeshes = new Map<number, THREE.Group>();
  private readonly backWallGroup = new THREE.Group();

  // Cute robot parts
  private readonly robotGroup = new THREE.Group();
  private readonly robotBodyMat: THREE.MeshStandardMaterial;
  private readonly leftPodRing: THREE.Mesh;
  private readonly rightPodRing: THREE.Mesh;
  private readonly leftPodRingMat: THREE.MeshStandardMaterial;
  private readonly rightPodRingMat: THREE.MeshStandardMaterial;
  private readonly activeHalo: THREE.Mesh;
  private readonly antennaGroup = new THREE.Group();
  private readonly antennaTipMat: THREE.MeshStandardMaterial;
  private readonly leftEyeGroup = new THREE.Group();
  private readonly rightEyeGroup = new THREE.Group();
  private readonly leftPupil = new THREE.Group();
  private readonly rightPupil = new THREE.Group();
  private readonly leftJetMesh: THREE.Mesh;
  private readonly rightJetMesh: THREE.Mesh;
  private readonly sampleBottleGroup = new THREE.Group();
  private readonly bioCoreMesh: THREE.Mesh;
  private sampleSwayAngle = 0;
  private jetParticleCooldown = 0;
  private abradeSparkCooldown = 0;

  // Elastic threads
  private readonly threadMeshes: Record<LegId, ElasticThreadMesh>;

  // Aiming visuals
  private readonly aimGroup = new THREE.Group();
  private readonly rangeRing: THREE.LineLoop;
  private readonly rangeRingMat: THREE.LineDashedMaterial;
  private readonly aimLine: THREE.Line;
  private readonly aimLineMat: THREE.LineDashedMaterial;
  private readonly aimLineGeo: THREE.BufferGeometry;
  private readonly hangPreviewLine: THREE.Line;
  private readonly hangPreviewGeo: THREE.BufferGeometry;
  private readonly hangPreviewEndDot: THREE.Mesh;
  private readonly snapMarker: THREE.Group;
  private readonly snapMarkerMat: THREE.MeshBasicMaterial;
  private readonly crosshairGroup = new THREE.Group();
  private readonly crosshairMat: THREE.MeshBasicMaterial;
  private readonly crosshairXGroup = new THREE.Group();

  // Particles & ambient motes
  private readonly particles: Particle[] = [];
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustData: Array<{ x: number; y: number; z: number; speed: number; phase: number }> = [];
  private readonly dummyObj = new THREE.Object3D();

  // Camera state
  private camPos = new THREE.Vector3(0, 1.5, 20);
  private camLook = new THREE.Vector3(0, 1.5, 0);
  private shakeIntensity = 0;

  // Plane for raycasting mouse/touch to z=0 world coords
  private readonly playPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly hitVec = new THREE.Vector3();

  // Smooth biome transition colors
  private currentFogColor = new THREE.Color(BIOMES[0].fog);
  private currentAmbientSky = new THREE.Color(BIOMES[0].ambient);
  private currentRimColor = new THREE.Color(BIOMES[0].rimLight);

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = this.currentFogColor.clone();
    this.fog = new THREE.FogExp2(BIOMES[0].fog, 0.022);
    this.scene.fog = this.fog;

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.5, 180);
    this.camera.position.copy(this.camPos);

    // Lighting
    this.ambientLight = new THREE.HemisphereLight(BIOMES[0].ambient, 0x0b101d, 1.05);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(BIOMES[0].keyLight, 1.55);
    this.keyLight.position.set(7, 14, 16);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(BIOMES[0].rimLight, 0.75);
    this.rimLight.position.set(-10, -4, 6);
    this.scene.add(this.rimLight);

    this.robotLight = new THREE.PointLight(0xfff4e0, 4.2, 16, 1.45);
    this.scene.add(this.robotLight);

    // Deep chimney background strata
    this.buildBackWall();
    this.scene.add(this.backWallGroup);

    // Cute box robot
    const robotMats = this.buildRobot();
    this.robotBodyMat = robotMats.bodyMat;
    this.leftPodRing = robotMats.leftRing;
    this.rightPodRing = robotMats.rightRing;
    this.leftPodRingMat = robotMats.leftRingMat;
    this.rightPodRingMat = robotMats.rightRingMat;
    this.activeHalo = robotMats.activeHalo;
    this.antennaTipMat = robotMats.antennaTipMat;
    this.leftJetMesh = robotMats.leftJetMesh;
    this.rightJetMesh = robotMats.rightJetMesh;
    this.bioCoreMesh = robotMats.bioCoreMesh;
    this.scene.add(this.robotGroup);

    // Elastic threads (color dynamically switches so active leg is vivid pink!)
    this.threadMeshes = {
      L: new ElasticThreadMesh(),
      R: new ElasticThreadMesh(),
    };
    this.scene.add(this.threadMeshes.L.group);
    this.scene.add(this.threadMeshes.R.group);

    // Aiming visuals (range ring, dotted ray, ghost hang preview, snap marker, crosshair)
    const aim = this.buildAimVisuals();
    this.rangeRing = aim.rangeRing;
    this.rangeRingMat = aim.rangeRingMat;
    this.aimLine = aim.aimLine;
    this.aimLineMat = aim.aimLineMat;
    this.aimLineGeo = aim.aimLineGeo;
    this.hangPreviewLine = aim.hangPreviewLine;
    this.hangPreviewGeo = aim.hangPreviewGeo;
    this.hangPreviewEndDot = aim.hangPreviewEndDot;
    this.snapMarker = aim.snapMarker;
    this.snapMarkerMat = aim.snapMarkerMat;
    this.crosshairMat = aim.crosshairMat;
    this.scene.add(this.aimGroup);

    // Spark/dust particle pool
    const maxParticles = 140;
    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        size: 0.1,
        color: new THREE.Color(0xffffff),
      });
    }
    const pGeo = new THREE.OctahedronGeometry(1, 0);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, maxParticles);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;
    const initColor = new THREE.Color(0xffffff);
    this.dummyObj.position.set(0, -9999, 0);
    this.dummyObj.scale.setScalar(0.0001);
    this.dummyObj.updateMatrix();
    for (let i = 0; i < maxParticles; i++) {
      this.particleMesh.setMatrixAt(i, this.dummyObj.matrix);
      this.particleMesh.setColorAt(i, initColor);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.particleMesh);

    // Ambient floating dust motes in the chimney
    const dustCount = 55;
    const dGeo = new THREE.OctahedronGeometry(0.06, 0);
    const dMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.35,
    });
    this.dustMesh = new THREE.InstancedMesh(dGeo, dMat, dustCount);
    this.dustMesh.frustumCulled = false;
    for (let i = 0; i < dustCount; i++) {
      this.dustData.push({
        x: (Math.random() - 0.5) * 12,
        y: (Math.random() - 0.5) * 28,
        z: -3.8 + Math.random() * 6.5,
        speed: 0.35 + Math.random() * 0.75,
        phase: Math.random() * Math.PI * 2,
      });
    }
    this.scene.add(this.dustMesh);

    this.handleResize();
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  public screenToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.raycaster.ray.intersectPlane(this.playPlane, this.hitVec);
    return { x: this.hitVec.x, y: this.hitVec.y };
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(0.65, this.shakeIntensity + amount);
  }

  public spawnBurst(
    pos: Vec2,
    normal: Vec2,
    colorHex: number,
    count: number,
    speedMin = 2,
    speedMax = 7
  ): void {
    let spawned = 0;
    for (const p of this.particles) {
      if (p.active) continue;
      p.active = true;
      p.pos.set(pos.x, pos.y, 0.15 + (Math.random() - 0.5) * 0.5);
      const angle =
        Math.atan2(normal.y, normal.x) + (Math.random() - 0.5) * 2.1;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      p.vel.set(Math.cos(angle) * spd, Math.sin(angle) * spd, (Math.random() - 0.5) * 3.5);
      p.maxLife = 0.25 + Math.random() * 0.38;
      p.life = p.maxLife;
      p.size = 0.06 + Math.random() * 0.09;
      p.color.setHex(colorHex);
      spawned++;
      if (spawned >= count) break;
    }
  }

  public clearChunks(): void {
    for (const [, group] of this.chunkMeshes) {
      this.disposeGroup(group);
      this.scene.remove(group);
    }
    this.chunkMeshes.clear();

    for (const [, bGroup] of this.bottleMeshes) {
      this.disposeGroup(bGroup);
      this.scene.remove(bGroup);
    }
    this.bottleMeshes.clear();

    for (const [, aGroup] of this.arrowMeshes) {
      this.disposeGroup(aGroup);
      this.scene.remove(aGroup);
    }
    this.arrowMeshes.clear();

    for (const [, hGroup] of this.hangingRopeMeshes) {
      this.disposeGroup(hGroup);
      this.scene.remove(hGroup);
    }
    this.hangingRopeMeshes.clear();
  }

  public syncChunks(chunks: RockChunk[]): void {
    const activeIds = new Set(chunks.map((c) => c.id));
    const activeBottleIds = new Set<number>();

    for (const [id, group] of this.chunkMeshes) {
      if (!activeIds.has(id)) {
        this.disposeGroup(group);
        this.scene.remove(group);
        this.chunkMeshes.delete(id);
      }
    }

    for (const chunk of chunks) {
      if (!this.chunkMeshes.has(chunk.id)) {
        const meshGroup = this.buildChunkMesh(chunk);
        this.chunkMeshes.set(chunk.id, meshGroup);
        this.scene.add(meshGroup);
      }

      for (const bottle of chunk.bottles) {
        if (!bottle.collected) {
          activeBottleIds.add(bottle.id);
          if (!this.bottleMeshes.has(bottle.id)) {
            const bMesh = this.buildBottleMesh(bottle);
            this.bottleMeshes.set(bottle.id, bMesh);
            this.scene.add(bMesh);
          }
        }
      }
    }

    for (const [id, bGroup] of this.bottleMeshes) {
      if (!activeBottleIds.has(id)) {
        this.disposeGroup(bGroup);
        this.scene.remove(bGroup);
        this.bottleMeshes.delete(id);
      }
    }
  }

  private buildBottleMesh(bottle: FuelBottle): THREE.Group {
    const g = new THREE.Group();
    g.position.set(bottle.x, bottle.y, 0.08);
    g.userData = { baseY: bottle.y, phase: bottle.phase };

    const capMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.35,
      metalness: 0.7,
    });
    const liquidMat = new THREE.MeshStandardMaterial({
      color: 0xa7f3d0,
      emissive: COLORS.FUEL_LIQUID,
      emissiveIntensity: 1.35,
      roughness: 0.15,
      metalness: 0.1,
    });

    // Pressurized fuel cell cylinder
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.54, 10), liquidMat);
    g.add(body);

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.21, 0.14, 10), capMat);
    topCap.position.y = 0.32;
    g.add(topCap);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.1, 8), capMat);
    nozzle.position.y = 0.42;
    g.add(nozzle);

    const bottomCap = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.18, 0.12, 10), capMat);
    bottomCap.position.y = -0.3;
    g.add(bottomCap);

    // Glowing halo ring around canister so it stands out against dark rock
    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.FUEL_GLOW,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.49, 20), haloMat);
    g.add(halo);

    // Slight tilt for iconic canister silhouette
    g.rotation.z = -0.18;
    return g;
  }

  public snapCamera(robot: RobotState, zoomLevel = 1): void {
    const targetZ = this.computeCameraZ(zoomLevel);
    this.camPos.set(robot.pos.x, robot.pos.y + 1.7, targetZ);
    this.camLook.set(robot.pos.x, robot.pos.y + 1.4, 0);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  public render(
    robot: RobotState,
    threads: Record<LegId, ThreadState>,
    arrows: FlyingRopeArrow[],
    hangingRopes: HangingRope[],
    activeLeg: LegId,
    phase: PlayPhase,
    aim: AimPreview | null,
    previewRadius: number | null,
    swingInput: number,
    spineAheadX: number,
    zoomLevel: number,
    dt: number,
    time: number
  ): void {
    // 1. Update subtle biome atmosphere based on altitude
    const biomeFloat = Math.max(0, robot.pos.y) / 36;
    const bIdx0 = Math.floor(biomeFloat) % BIOMES.length;
    const bIdx1 = (bIdx0 + 1) % BIOMES.length;
    const bT = biomeFloat - Math.floor(biomeFloat);
    const smoothT = bT * bT * (3 - 2 * bT);

    const p0 = BIOMES[bIdx0];
    const p1 = BIOMES[bIdx1];
    this.currentFogColor.setHex(p0.fog).lerp(new THREE.Color(p1.fog), smoothT);
    this.currentAmbientSky.setHex(p0.ambient).lerp(new THREE.Color(p1.ambient), smoothT);
    this.currentRimColor.setHex(p0.rimLight).lerp(new THREE.Color(p1.rimLight), smoothT);

    (this.scene.background as THREE.Color).copy(this.currentFogColor);
    this.fog.color.copy(this.currentFogColor);
    // Thin fog slightly when zoomed out so tactical scouting remains crystal clear
    this.fog.density = 0.021 / Math.sqrt(Math.max(0.85, zoomLevel));
    this.ambientLight.color.copy(this.currentAmbientSky);
    this.rimLight.color.copy(this.currentRimColor);

    // 2. Smooth 2.5D camera tracking following curvy fissure with subtle 3D parallax, zoom & shake
    const targetZ = this.computeCameraZ(zoomLevel);
    const lookUpBoost = 1.85 + Math.max(0, zoomLevel - 1) * 3.8;
    const targetCamX = robot.pos.x * 0.84 + spineAheadX * 0.16;
    const targetCamY = robot.pos.y + lookUpBoost;
    const lerpRate = 1 - Math.exp(-6.2 * dt);

    this.camPos.x += (targetCamX - this.camPos.x) * lerpRate;
    this.camPos.y += (targetCamY - this.camPos.y) * lerpRate;
    this.camPos.z += (targetZ - this.camPos.z) * lerpRate;

    this.camLook.x += (robot.pos.x * 0.72 + spineAheadX * 0.28 - this.camLook.x) * lerpRate;
    this.camLook.y += (robot.pos.y + lookUpBoost - 0.5 - this.camLook.y) * lerpRate;

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0.002) {
      shakeX = (Math.random() - 0.5) * 2 * this.shakeIntensity;
      shakeY = (Math.random() - 0.5) * 2 * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.9);
    }

    this.camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    this.camera.lookAt(this.camLook.x, this.camLook.y, 0);

    // Keep key light & background strata centered on curving fissure
    this.keyLight.position.set(this.camPos.x + 7, this.camPos.y + 12, 16);
    this.keyLight.target.position.set(this.camPos.x, this.camPos.y, 0);
    this.keyLight.target.updateMatrixWorld();

    this.backWallGroup.position.x = Math.floor(this.camPos.x / 6.8) * 6.8;
    this.backWallGroup.position.y = Math.floor(this.camPos.y / 12) * 12;

    // 3. Update cute robot transform, expressive face & swing thrusters
    this.updateRobotVisual(robot, activeLeg, phase, aim, swingInput, dt, time);

    // 4. Update elastic spider threads (active leg vivid pink, merged amber, fraying sparks!)
    const sockL = getSocketWorldPos(robot, 'L');
    const sockR = getSocketWorldPos(robot, 'R');
    this.threadMeshes.L.update(sockL, threads.L, activeLeg === 'L', time);
    this.threadMeshes.R.update(sockR, threads.R, activeLeg === 'R', time);

    this.abradeSparkCooldown -= dt;
    if (this.abradeSparkCooldown <= 0) {
      for (const legId of ['L', 'R'] as const) {
        const th = threads[legId];
        if (th.status === 'ATTACHED' && th.isAbrading && th.abradePoint) {
          this.spawnBurst(th.abradePoint, { x: 0, y: 1 }, COLORS.MERGED_ROPE, 2, 1.5, 4.2);
          this.abradeSparkCooldown = 0.075;
        }
      }
    }

    // 5. Sync & animate flying rope arrows and dangling hanging ropes
    this.syncArrowsAndHangingRopes(arrows, hangingRopes, time);

    // 6. Animate collectible fuel canisters
    for (const [, bGroup] of this.bottleMeshes) {
      const baseY = bGroup.userData.baseY as number;
      const bPhase = bGroup.userData.phase as number;
      bGroup.position.y = baseY + Math.sin(time * 2.8 + bPhase) * 0.16;
      bGroup.rotation.y = time * 1.5 + bPhase;
    }

    // 7. Update crosshair, dynamic range circle, hang-drop preview, and snap marker
    const activeSocket = activeLeg === 'L' ? sockL : sockR;
    this.updateAimVisuals(phase, aim, activeSocket, previewRadius, time);

    // 6. Update particles & ambient floating dust
    this.updateParticles(dt);
    this.updateDust(time, dt);

    this.renderer.render(this.scene, this.camera);
  }

  private computeCameraZ(zoomLevel = 1): number {
    // On narrow portrait mobile viewports, pull camera back gently so full chimney width is visible
    const aspect = this.camera.aspect;
    let baseZ = 19.2;
    if (aspect < 0.72) {
      baseZ = Math.min(31, (18.5 / Math.max(0.45, aspect)) * 0.68);
    } else if (aspect < 1.0) {
      baseZ = 22.5;
    }
    return baseZ * zoomLevel;
  }

  private buildBackWall(): void {
    // Wide layered dark rocky chimney background strata so zoomed-out scouting never exposes edges
    const backMat = new THREE.MeshStandardMaterial({
      color: 0x181f2e,
      roughness: 0.96,
      metalness: 0.04,
      flatShading: true,
    });
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0x20293d,
      roughness: 0.92,
      metalness: 0.08,
      flatShading: true,
    });

    const plane = new THREE.Mesh(new THREE.PlaneGeometry(110, 150, 18, 28), backMat);
    const pos = plane.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = Math.sin(x * 0.65 + y * 0.35) * 0.72 + Math.cos(y * 0.85) * 0.35;
      pos.setZ(i, z);
    }
    plane.geometry.computeVertexNormals();
    plane.position.set(0, 0, -6.4);
    this.backWallGroup.add(plane);

    // Subtle vertical sedimentary pillars in deep background for 3D parallax depth
    for (let i = -8; i <= 8; i++) {
      const pillarGeo = new THREE.BoxGeometry(1.5 + (Math.abs(i) % 2) * 0.7, 140, 1.5, 1, 20, 1);
      const pPos = pillarGeo.attributes.position;
      for (let v = 0; v < pPos.count; v++) {
        pPos.setX(v, pPos.getX(v) + Math.sin(pPos.getY(v) * 0.6 + i) * 0.24);
      }
      pillarGeo.computeVertexNormals();
      const pillar = new THREE.Mesh(pillarGeo, ridgeMat);
      pillar.position.set(i * 3.4, 0, -5.2 - (Math.abs(i) % 2) * 0.7);
      this.backWallGroup.add(pillar);
    }
  }

  private buildRobot(): {
    bodyMat: THREE.MeshStandardMaterial;
    leftRing: THREE.Mesh;
    rightRing: THREE.Mesh;
    leftRingMat: THREE.MeshStandardMaterial;
    rightRingMat: THREE.MeshStandardMaterial;
    activeHalo: THREE.Mesh;
    antennaTipMat: THREE.MeshStandardMaterial;
    leftJetMesh: THREE.Mesh;
    rightJetMesh: THREE.Mesh;
    bioCoreMesh: THREE.Mesh;
  } {
    // Rounded chamfered box body
    const w = PHYSICS.ROBOT_HALF_W * 2;
    const h = PHYSICS.ROBOT_HALF_H * 2;
    const r = 0.18;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.72,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.07,
      bevelSegments: 3,
    });
    bodyGeo.translate(0, 0, -0.36);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: COLORS.ROBOT_BODY,
      roughness: 0.32,
      metalness: 0.25,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    this.robotGroup.add(bodyMesh);

    // Metallic top & bottom trim bands
    const trimMat = new THREE.MeshStandardMaterial({
      color: COLORS.ROBOT_TRIM,
      roughness: 0.45,
      metalness: 0.65,
    });
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.1, 0.76), trimMat);
    topCap.position.set(0, h / 2 + 0.07, 0);
    this.robotGroup.add(topCap);

    const bottomPlate = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.09, 0.72), trimMat);
    bottomPlate.position.set(0, -h / 2 - 0.05, 0);
    this.robotGroup.add(bottomPlate);

    // Biological research sample containment vial hanging under the robot's bottom!
    this.sampleBottleGroup.position.set(0, -h / 2 - 0.09, 0.04);
    const mountCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.08, 12), trimMat);
    mountCollar.position.y = -0.04;
    this.sampleBottleGroup.add(mountCollar);

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.38,
      roughness: 0.08,
      metalness: 0.15,
    });
    const vialTube = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.32, 14), glassMat);
    vialTube.position.y = -0.23;
    this.sampleBottleGroup.add(vialTube);

    const vialDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      glassMat
    );
    vialDome.position.y = -0.39;
    this.sampleBottleGroup.add(vialDome);

    const bioLiquidMat = new THREE.MeshStandardMaterial({
      color: 0x86efac,
      emissive: COLORS.BIO_SAMPLE,
      emissiveIntensity: 1.15,
      transparent: true,
      opacity: 0.85,
      roughness: 0.15,
    });
    const bioFluid = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.21, 12), bioLiquidMat);
    bioFluid.position.y = -0.28;
    this.sampleBottleGroup.add(bioFluid);

    const bioBottom = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), bioLiquidMat);
    bioBottom.position.y = -0.385;
    this.sampleBottleGroup.add(bioBottom);

    // Glowing organic deep-core biological nucleus suspended inside the flask
    const bioCoreMat = new THREE.MeshBasicMaterial({ color: 0xeafff2 });
    const bioCoreMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.068, 0), bioCoreMat);
    bioCoreMesh.position.set(0, -0.28, 0);
    this.sampleBottleGroup.add(bioCoreMesh);

    const bottomRim = new THREE.Mesh(new THREE.TorusGeometry(0.158, 0.018, 6, 16), trimMat);
    bottomRim.rotation.x = Math.PI / 2;
    bottomRim.position.y = -0.36;
    this.sampleBottleGroup.add(bottomRim);

    this.robotGroup.add(this.sampleBottleGroup);

    // Cute bobbing antenna on top
    this.antennaGroup.position.set(0, h / 2 + 0.12, 0);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.34, 8), trimMat);
    stem.position.y = 0.17;
    this.antennaGroup.add(stem);

    const antennaTipMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: COLORS.ACTIVE_LEG,
      emissiveIntensity: 1.6,
      roughness: 0.15,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 12), antennaTipMat);
    bulb.position.y = 0.36;
    this.antennaGroup.add(bulb);
    this.robotGroup.add(this.antennaGroup);

    // Glossy dark face visor
    const visorGeo = new THREE.BoxGeometry(w * 0.86, h * 0.68, 0.12);
    const visorMat = new THREE.MeshStandardMaterial({
      color: COLORS.ROBOT_VISOR,
      roughness: 0.12,
      metalness: 0.5,
    });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.03, 0.43);
    this.robotGroup.add(visor);

    // Two big cute expressive eyes!
    const buildEye = (eyeGroup: THREE.Group, pupilGroup: THREE.Group, xOffset: number) => {
      eyeGroup.position.set(xOffset, 0.04, 0.49);

      const scleraMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xdbeafe,
        emissiveIntensity: 0.45,
        roughness: 0.1,
      });
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 18), scleraMat);
      sclera.scale.set(1.0, 1.12, 0.42);
      eyeGroup.add(sclera);

      // Pupil + bright glossy catchlights
      const irisMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x1e3a5f,
        emissiveIntensity: 0.35,
        roughness: 0.08,
      });
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 14), irisMat);
      iris.scale.set(1, 1.05, 0.45);
      iris.position.z = 0.065;
      pupilGroup.add(iris);

      const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const bigGlint = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), glintMat);
      bigGlint.position.set(0.045, 0.052, 0.11);
      pupilGroup.add(bigGlint);

      const tinyGlint = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), glintMat);
      tinyGlint.position.set(-0.04, -0.04, 0.11);
      pupilGroup.add(tinyGlint);

      eyeGroup.add(pupilGroup);
      this.robotGroup.add(eyeGroup);
    };

    buildEye(this.leftEyeGroup, this.leftPupil, -0.22);
    buildEye(this.rightEyeGroup, this.rightPupil, 0.22);

    // Left & Right Thread Launcher Shoulder Pods
    const podGeo = new THREE.CylinderGeometry(0.13, 0.16, 0.22, 12);
    podGeo.rotateZ(Math.PI / 2);

    const ringGeo = new THREE.TorusGeometry(0.135, 0.036, 8, 16);
    ringGeo.rotateY(Math.PI / 2);

    const leftPod = new THREE.Mesh(podGeo, trimMat);
    leftPod.position.set(PHYSICS.SOCKET_L.x - 0.04, PHYSICS.SOCKET_L.y, 0);
    this.robotGroup.add(leftPod);

    const leftRingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: COLORS.ACTIVE_LEG,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const leftRing = new THREE.Mesh(ringGeo, leftRingMat);
    leftRing.position.set(PHYSICS.SOCKET_L.x - 0.12, PHYSICS.SOCKET_L.y, 0);
    this.robotGroup.add(leftRing);

    const rightPod = new THREE.Mesh(podGeo, trimMat);
    rightPod.position.set(PHYSICS.SOCKET_R.x + 0.04, PHYSICS.SOCKET_R.y, 0);
    this.robotGroup.add(rightPod);

    const rightRingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: COLORS.SUPPORT_LEG,
      emissiveIntensity: 0.7,
      roughness: 0.2,
    });
    const rightRing = new THREE.Mesh(ringGeo, rightRingMat);
    rightRing.position.set(PHYSICS.SOCKET_R.x + 0.12, PHYSICS.SOCKET_R.y, 0);
    this.robotGroup.add(rightRing);

    // Bright pink pulsing halo ring that sits around the currently active shoulder pod!
    const activeHaloMat = new THREE.MeshBasicMaterial({
      color: COLORS.ACTIVE_LEG_BRIGHT,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const activeHalo = new THREE.Mesh(new THREE.RingGeometry(0.19, 0.26, 20), activeHaloMat);
    activeHalo.position.set(PHYSICS.SOCKET_L.x - 0.1, PHYSICS.SOCKET_L.y, 0.45);
    this.robotGroup.add(activeHalo);

    // Cute lower side swing-thruster nozzles & plasma jet cones
    const nozzleGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.14, 10);
    nozzleGeo.rotateZ(Math.PI / 2);
    const leftNozzle = new THREE.Mesh(nozzleGeo, trimMat);
    leftNozzle.position.set(-w / 2 - 0.06, -0.22, 0);
    this.robotGroup.add(leftNozzle);

    const rightNozzle = new THREE.Mesh(nozzleGeo, trimMat);
    rightNozzle.position.set(w / 2 + 0.06, -0.22, 0);
    this.robotGroup.add(rightNozzle);

    const jetMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.9,
    });
    const leftJetGeo = new THREE.ConeGeometry(0.11, 0.56, 8);
    leftJetGeo.rotateZ(Math.PI / 2);
    leftJetGeo.translate(-0.28, 0, 0);
    const leftJetMesh = new THREE.Mesh(leftJetGeo, jetMat);
    leftJetMesh.position.set(-w / 2 - 0.1, -0.22, 0);
    leftJetMesh.visible = false;
    this.robotGroup.add(leftJetMesh);

    const rightJetGeo = new THREE.ConeGeometry(0.11, 0.56, 8);
    rightJetGeo.rotateZ(-Math.PI / 2);
    rightJetGeo.translate(0.28, 0, 0);
    const rightJetMesh = new THREE.Mesh(rightJetGeo, jetMat);
    rightJetMesh.position.set(w / 2 + 0.1, -0.22, 0);
    rightJetMesh.visible = false;
    this.robotGroup.add(rightJetMesh);

    return {
      bodyMat,
      leftRing,
      rightRing,
      leftRingMat,
      rightRingMat,
      activeHalo,
      antennaTipMat,
      leftJetMesh,
      rightJetMesh,
      bioCoreMesh,
    };
  }

  private buildChunkMesh(chunk: RockChunk): THREE.Group {
    const group = new THREE.Group();
    const palette = BIOMES[chunk.biomeIndex % BIOMES.length];

    const rockMat = new THREE.MeshStandardMaterial({
      color: palette.rockPrimary,
      roughness: 0.88,
      metalness: 0.08,
      flatShading: true,
    });

    const islandMat = new THREE.MeshStandardMaterial({
      color: palette.rockAccent,
      roughness: 0.82,
      metalness: 0.14,
      flatShading: true,
    });

    // Extrude backward into the chimney (-4.8 -> 0) with crisp minimal XY bevel so front ceiling/wall silhouettes match z=0 physics 1-to-1!
    const extrudeOpts: THREE.ExtrudeGeometryOptions = {
      depth: 4.8,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.03,
      bevelSegments: 2,
      curveSegments: 1,
    };

    // Left wall 3D solid (dynamic outer boundary so sweeping curvy fissures & zoom-outs never clip!)
    let minLeftX = Infinity;
    for (const p of chunk.leftPoints) {
      if (p.x < minLeftX) minLeftX = p.x;
    }
    const outerLeftX = minLeftX - 36;
    const leftShape = new THREE.Shape();
    leftShape.moveTo(outerLeftX, chunk.yStart - 0.15);
    for (const p of chunk.leftPoints) {
      leftShape.lineTo(p.x, p.y);
    }
    leftShape.lineTo(outerLeftX, chunk.yEnd + 0.15);
    leftShape.closePath();

    const leftGeo = new THREE.ExtrudeGeometry(leftShape, extrudeOpts);
    leftGeo.translate(0, 0, -4.8);
    this.roughenExtrudedFaces(leftGeo, chunk.id * 17 + 1);
    const leftMesh = new THREE.Mesh(leftGeo, rockMat);
    group.add(leftMesh);

    // Right wall 3D solid (dynamic outer boundary)
    let maxRightX = -Infinity;
    for (const p of chunk.rightPoints) {
      if (p.x > maxRightX) maxRightX = p.x;
    }
    const outerRightX = maxRightX + 36;
    const rightShape = new THREE.Shape();
    rightShape.moveTo(outerRightX, chunk.yStart - 0.15);
    for (const p of chunk.rightPoints) {
      rightShape.lineTo(p.x, p.y);
    }
    rightShape.lineTo(outerRightX, chunk.yEnd + 0.15);
    rightShape.closePath();

    const rightGeo = new THREE.ExtrudeGeometry(rightShape, extrudeOpts);
    rightGeo.translate(0, 0, -4.8);
    this.roughenExtrudedFaces(rightGeo, chunk.id * 17 + 2);
    const rightMesh = new THREE.Mesh(rightGeo, rockMat);
    group.add(rightMesh);

    // Optional central spiky rock islands (front face aligned cleanly to z=0)
    for (let idx = 0; idx < chunk.islands.length; idx++) {
      const poly = chunk.islands[idx];
      if (poly.length < 3) continue;
      const shape = new THREE.Shape();
      shape.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        shape.lineTo(poly[i].x, poly[i].y);
      }
      shape.closePath();

      const iGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 2.8,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.03,
        bevelSegments: 2,
      });
      iGeo.translate(0, 0, -2.8);
      this.roughenExtrudedFaces(iGeo, chunk.id * 31 + idx);
      const iMesh = new THREE.Mesh(iGeo, islandMat);
      group.add(iMesh);
    }

    return group;
  }

  private roughenExtrudedFaces(geo: THREE.BufferGeometry, seed: number): void {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      // Roughen deep recessed rock facets (z < -0.5) while keeping the front silhouette at z≈0 razor-faithful to physics!
      if (z < -0.5) {
        const hash = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
        const frac = hash - Math.floor(hash);
        pos.setZ(i, z + (frac - 0.5) * 0.55);
      }
    }
    geo.computeVertexNormals();
  }

  private syncArrowsAndHangingRopes(
    arrows: FlyingRopeArrow[],
    hangingRopes: HangingRope[],
    time: number
  ): void {
    // 1. Flying detached rope arrows
    const activeArrowIds = new Set(arrows.map((a) => a.id));
    for (const [id, g] of this.arrowMeshes) {
      if (!activeArrowIds.has(id)) {
        this.disposeGroup(g);
        this.scene.remove(g);
        this.arrowMeshes.delete(id);
      }
    }

    for (const a of arrows) {
      let g = this.arrowMeshes.get(a.id);
      if (!g) {
        g = new THREE.Group();
        const tipMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: COLORS.ACTIVE_LEG_BRIGHT,
          emissiveIntensity: 1.8,
          roughness: 0.15,
        });
        // Glowing harpoon dart head pointing along +Y in local space
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.44, 6), tipMat);
        head.position.y = -0.1;
        g.add(head);

        // Trailing coiled rope tail behind the dart
        const tailMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: COLORS.SUPPORT_LEG,
          emissiveIntensity: 1.25,
          roughness: 0.25,
        });
        const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.032, 1.0, 6), tailMat);
        tail.name = 'tail';
        g.add(tail);

        this.arrowMeshes.set(a.id, g);
        this.scene.add(g);
      }

      g.position.set(a.pos.x, a.pos.y, 0.12);
      g.rotation.z = Math.atan2(a.dir.y, a.dir.x) - Math.PI / 2;

      const tailLen = Math.max(0.4, Math.min(a.traveled, Math.min(a.spoolLength, 2.8)));
      const tailMesh = g.getObjectByName('tail') as THREE.Mesh;
      tailMesh.scale.set(a.thicknessScale, tailLen, a.thicknessScale);
      tailMesh.position.y = -0.25 - tailLen * 0.5;
    }

    // 2. Dangling hanging ropes stuck to distant rock surfaces
    const activeHangingIds = new Set(hangingRopes.map((r) => r.id));
    for (const [id, g] of this.hangingRopeMeshes) {
      if (!activeHangingIds.has(id)) {
        this.disposeGroup(g);
        this.scene.remove(g);
        this.hangingRopeMeshes.delete(id);
      }
    }

    for (const r of hangingRopes) {
      let g = this.hangingRopeMeshes.get(r.id);
      if (!g) {
        g = new THREE.Group();

        // Anchor pad glued to rock
        const padMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: COLORS.SUPPORT_LEG,
          emissiveIntensity: 1.3,
          roughness: 0.2,
        });
        const padGeo = new THREE.CylinderGeometry(0.22, 0.15, 0.13, 7);
        padGeo.rotateZ(Math.PI / 2);
        const pad = new THREE.Mesh(padGeo, padMat);
        pad.name = 'pad';
        g.add(pad);

        // Dangling rope body (unit cylinder scaled dynamically)
        const cordMat = new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          emissive: COLORS.SUPPORT_LEG,
          emissiveIntensity: 0.95,
          roughness: 0.22,
        });
        const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.056, 1.0, 7), cordMat);
        cord.name = 'cord';
        g.add(cord);

        // Glowing bob/knot at bottom tip so hanging ropes stand out cleanly
        const bobMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: COLORS.MERGED_ROPE,
          emissiveIntensity: 1.35,
          roughness: 0.18,
        });
        const bob = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), bobMat);
        bob.name = 'bob';
        g.add(bob);

        this.hangingRopeMeshes.set(r.id, g);
        this.scene.add(g);
      }

      const tail = getHangingRopeTail(r);
      const dx = tail.x - r.anchor.x;
      const dy = tail.y - r.anchor.y;
      const len = Math.max(0.1, Math.hypot(dx, dy));

      const pad = g.getObjectByName('pad') as THREE.Mesh;
      pad.position.set(r.anchor.x, r.anchor.y, 0.08);
      pad.rotation.z = Math.atan2(r.anchorNormal.y, r.anchorNormal.x);

      const cord = g.getObjectByName('cord') as THREE.Mesh;
      cord.position.set((r.anchor.x + tail.x) * 0.5, (r.anchor.y + tail.y) * 0.5, 0.08);
      cord.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
      cord.scale.set(r.thicknessScale, len, r.thicknessScale);

      const bob = g.getObjectByName('bob') as THREE.Mesh;
      bob.position.set(tail.x, tail.y, 0.1);
      bob.scale.setScalar(1 + Math.sin(time * 5.5 + r.id) * 0.14);
    }
  }

  private buildAimVisuals(): {
    rangeRing: THREE.LineLoop;
    rangeRingMat: THREE.LineDashedMaterial;
    aimLine: THREE.Line;
    aimLineMat: THREE.LineDashedMaterial;
    aimLineGeo: THREE.BufferGeometry;
    hangPreviewLine: THREE.Line;
    hangPreviewGeo: THREE.BufferGeometry;
    hangPreviewEndDot: THREE.Mesh;
    snapMarker: THREE.Group;
    snapMarkerMat: THREE.MeshBasicMaterial;
    crosshairMat: THREE.MeshBasicMaterial;
  } {
    // Unit-radius dashed range ring at z=0.22 (virtually zero parallax offset from z=0 rock edges!)
    const ringPts: THREE.Vector3[] = [];
    const ringSteps = 72;
    for (let i = 0; i < ringSteps; i++) {
      const a = (i / ringSteps) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0.22));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const rangeRingMat = new THREE.LineDashedMaterial({
      color: COLORS.ACTIVE_LEG,
      dashSize: 0.06,
      gapSize: 0.045,
      transparent: true,
      opacity: 0.52,
    });
    const rangeRing = new THREE.LineLoop(ringGeo, rangeRingMat);
    rangeRing.computeLineDistances();
    this.aimGroup.add(rangeRing);

    // Dotted sightline from active socket to target
    const aimLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0.24),
      new THREE.Vector3(1, 1, 0.24),
    ]);
    const aimLineMat = new THREE.LineDashedMaterial({
      color: COLORS.ACTIVE_LEG,
      dashSize: 0.24,
      gapSize: 0.18,
      transparent: true,
      opacity: 0.72,
    });
    const aimLine = new THREE.Line(aimLineGeo, aimLineMat);
    aimLine.computeLineDistances();
    this.aimGroup.add(aimLine);

    // Ghost vertical drop-preview line showing how far down an arrow-shot rope will hang!
    const hangPreviewGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0.25),
      new THREE.Vector3(0, -1, 0.25),
    ]);
    const hangPreviewMat = new THREE.LineDashedMaterial({
      color: COLORS.SUPPORT_LEG,
      dashSize: 0.22,
      gapSize: 0.18,
      transparent: true,
      opacity: 0.55,
    });
    const hangPreviewLine = new THREE.Line(hangPreviewGeo, hangPreviewMat);
    hangPreviewLine.computeLineDistances();
    hangPreviewLine.visible = false;
    this.aimGroup.add(hangPreviewLine);

    const hangPreviewEndDot = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.17, 16),
      new THREE.MeshBasicMaterial({
        color: COLORS.MERGED_ROPE,
        transparent: true,
        opacity: 0.8,
      })
    );
    hangPreviewEndDot.position.z = 0.27;
    hangPreviewEndDot.visible = false;
    this.aimGroup.add(hangPreviewEndDot);

    // Snap target diamond on the exact rock impact point
    const snapMarker = new THREE.Group();
    const snapMarkerMat = new THREE.MeshBasicMaterial({
      color: COLORS.ACTIVE_LEG_BRIGHT,
      transparent: true,
      opacity: 0.95,
    });
    const diamondGeo = new THREE.RingGeometry(0.16, 0.26, 4);
    const diamond = new THREE.Mesh(diamondGeo, snapMarkerMat);
    snapMarker.add(diamond);
    const centerDot = new THREE.Mesh(new THREE.CircleGeometry(0.08, 12), snapMarkerMat);
    snapMarker.add(centerDot);
    snapMarker.position.z = 0.28;
    this.aimGroup.add(snapMarker);

    // Movable 4-tick crosshair
    const crosshairMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    const tickGeo = new THREE.PlaneGeometry(0.32, 0.065);
    const offsets: Array<[number, number, number]> = [
      [0.32, 0, 0],
      [-0.32, 0, 0],
      [0, 0.32, Math.PI / 2],
      [0, -0.32, Math.PI / 2],
    ];
    for (const [ox, oy, rot] of offsets) {
      const m = new THREE.Mesh(tickGeo, crosshairMat);
      m.position.set(ox, oy, 0);
      m.rotation.z = rot;
      this.crosshairGroup.add(m);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.13, 0.175, 20), crosshairMat);
    this.crosshairGroup.add(ring);

    // Subtle 'X' indicator inside crosshair when no rock is in range
    const xBarGeo = new THREE.PlaneGeometry(0.34, 0.055);
    const xMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    const x1 = new THREE.Mesh(xBarGeo, xMat);
    x1.rotation.z = Math.PI / 4;
    const x2 = new THREE.Mesh(xBarGeo, xMat);
    x2.rotation.z = -Math.PI / 4;
    this.crosshairXGroup.add(x1, x2);
    this.crosshairXGroup.visible = false;
    this.crosshairGroup.add(this.crosshairXGroup);

    this.crosshairGroup.position.z = 0.32;
    this.aimGroup.add(this.crosshairGroup);

    return {
      rangeRing,
      rangeRingMat,
      aimLine,
      aimLineMat,
      aimLineGeo,
      hangPreviewLine,
      hangPreviewGeo,
      hangPreviewEndDot,
      snapMarker,
      snapMarkerMat,
      crosshairMat,
    };
  }

  private updateRobotVisual(
    robot: RobotState,
    activeLeg: LegId,
    phase: PlayPhase,
    aim: AimPreview | null,
    swingInput: number,
    dt: number,
    time: number
  ): void {
    this.robotGroup.position.set(robot.pos.x, robot.pos.y, 0);
    this.robotGroup.rotation.z = robot.angle;

    // Slight dynamic 3D yaw lean into horizontal velocity for juicy 2.5D charm
    const targetYaw = Math.max(-0.26, Math.min(0.26, robot.vel.x * 0.032));
    this.robotGroup.rotation.y += (targetYaw - this.robotGroup.rotation.y) * Math.min(1, dt * 10);

    // Move headlight with robot
    this.robotLight.position.set(robot.pos.x, robot.pos.y + 0.4, 2.8);

    // Antenna bob & biological sample vial gentle pendulum sway
    this.antennaTipMat.emissive.setHex(COLORS.ACTIVE_LEG);
    this.antennaGroup.rotation.z = Math.max(-0.55, Math.min(0.55, -robot.vel.x * 0.045 - robot.omega * 0.08));

    const targetSampleSway = Math.max(-0.48, Math.min(0.48, -robot.angle * 0.55 - robot.vel.x * 0.032));
    this.sampleSwayAngle += (targetSampleSway - this.sampleSwayAngle) * Math.min(1, dt * 10);
    this.sampleBottleGroup.rotation.z = this.sampleSwayAngle;
    this.bioCoreMesh.position.y = -0.28 + Math.sin(time * 3.4) * 0.035;
    this.bioCoreMesh.rotation.y = time * 1.8;
    this.bioCoreMesh.scale.setScalar(0.92 + Math.sin(time * 5.0) * 0.12);

    // Strongly emphasize the currently played leg in bright neon pink; resting leg in calm cyan
    const pulse = 1.4 + Math.sin(time * 8.5) * 0.6;
    const activeScale = 1.28 + Math.sin(time * 8.5) * 0.14;
    const isLeft = activeLeg === 'L';

    this.leftPodRingMat.emissive.setHex(isLeft ? COLORS.ACTIVE_LEG : COLORS.SUPPORT_LEG);
    this.leftPodRingMat.emissiveIntensity = isLeft ? pulse + 0.5 : 0.4;
    this.leftPodRing.scale.setScalar(isLeft ? activeScale : 0.92);

    this.rightPodRingMat.emissive.setHex(!isLeft ? COLORS.ACTIVE_LEG : COLORS.SUPPORT_LEG);
    this.rightPodRingMat.emissiveIntensity = !isLeft ? pulse + 0.5 : 0.4;
    this.rightPodRing.scale.setScalar(!isLeft ? activeScale : 0.92);

    const showHalo = phase !== 'TITLE' && phase !== 'GAME_OVER';
    this.activeHalo.visible = showHalo;
    if (showHalo) {
      const sockLocal = isLeft ? PHYSICS.SOCKET_L : PHYSICS.SOCKET_R;
      this.activeHalo.position.set(
        sockLocal.x + (isLeft ? -0.14 : 0.14),
        sockLocal.y,
        0.46
      );
      const haloScale = 1.0 + Math.sin(time * 7.5) * 0.22;
      this.activeHalo.scale.setScalar(haloScale);
    }

    // Damage / invulnerability flash
    if (robot.invulnTimer > 0) {
      const flash = Math.sin(time * 36) > 0;
      this.robotBodyMat.emissive.setHex(flash ? 0xf43f5e : 0x000000);
      this.robotBodyMat.emissiveIntensity = flash ? 0.55 : 0;
    } else {
      this.robotBodyMat.emissive.setHex(0x000000);
      this.robotBodyMat.emissiveIntensity = 0;
    }

    // Expressive eyes: look toward crosshair or velocity
    let targetLookX = 0;
    let targetLookY = 0;
    if (aim && phase !== 'TITLE' && phase !== 'GAME_OVER') {
      const dx = aim.crosshair.x - robot.pos.x;
      const dy = aim.crosshair.y - robot.pos.y;
      const c = Math.cos(-robot.angle);
      const s = Math.sin(-robot.angle);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const l = Math.hypot(lx, ly) || 1;
      targetLookX = (lx / l) * 0.058;
      targetLookY = (ly / l) * 0.058;
    } else {
      targetLookX = Math.max(-0.05, Math.min(0.05, robot.vel.x * 0.008));
      targetLookY = Math.max(-0.05, Math.min(0.05, robot.vel.y * 0.008));
    }
    robot.eyeLook.x += (targetLookX - robot.eyeLook.x) * Math.min(1, dt * 14);
    robot.eyeLook.y += (targetLookY - robot.eyeLook.y) * Math.min(1, dt * 14);

    this.leftPupil.position.set(robot.eyeLook.x, robot.eyeLook.y, 0);
    this.rightPupil.position.set(robot.eyeLook.x, robot.eyeLook.y, 0);

    // Natural blinking & wince/surprise scaling
    robot.blinkTimer -= dt;
    if (robot.blinkTimer <= 0) {
      robot.blinkDuration = 0.13;
      robot.blinkTimer = 2.6 + Math.random() * 3.2;
    }
    let eyeScaleY = 1.0;
    let eyeScaleX = 1.0;

    if (robot.blinkDuration > 0) {
      robot.blinkDuration = Math.max(0, robot.blinkDuration - dt);
      const b = Math.sin((robot.blinkDuration / 0.13) * Math.PI);
      eyeScaleY = 1 - b * 0.88;
    }

    if (robot.winceTimer > 0) {
      eyeScaleY *= 0.42;
      eyeScaleX *= 1.15;
    } else {
      const speed = Math.hypot(robot.vel.x, robot.vel.y);
      if (speed > 8.5) {
        // Surprised wide eyes during fast swings/falls!
        const wide = Math.min(0.22, (speed - 8.5) * 0.025);
        eyeScaleY *= 1 + wide;
        eyeScaleX *= 1 + wide * 0.7;
      }
    }

    this.leftEyeGroup.scale.set(eyeScaleX, eyeScaleY, 1);
    this.rightEyeGroup.scale.set(eyeScaleX, eyeScaleY, 1);

    // Side kinetic swing-thruster visual FX (fires opposite to push direction!)
    const pumpingRight = swingInput > 0.1 && phase !== 'TITLE' && phase !== 'GAME_OVER';
    const pumpingLeft = swingInput < -0.1 && phase !== 'TITLE' && phase !== 'GAME_OVER';

    this.leftJetMesh.visible = pumpingRight;
    this.rightJetMesh.visible = pumpingLeft;

    const flicker = 0.8 + Math.sin(time * 52) * 0.28;
    if (pumpingRight) {
      this.leftJetMesh.scale.set(flicker, 0.9 + Math.sin(time * 40) * 0.15, 1);
    }
    if (pumpingLeft) {
      this.rightJetMesh.scale.set(flicker, 0.9 + Math.sin(time * 40) * 0.15, 1);
    }

    this.jetParticleCooldown -= dt;
    if ((pumpingRight || pumpingLeft) && this.jetParticleCooldown <= 0) {
      this.jetParticleCooldown = 0.045;
      const side = pumpingRight ? -1 : 1; // exhaust shoots out opposite side
      const c = Math.cos(robot.angle);
      const s = Math.sin(robot.angle);
      const lx = side * (PHYSICS.ROBOT_HALF_W + 0.15);
      const ly = -0.22;
      const worldJetPos = {
        x: robot.pos.x + lx * c - ly * s,
        y: robot.pos.y + lx * s + ly * c,
      };
      const exhaustNormal = { x: side * c, y: side * s };
      this.spawnBurst(worldJetPos, exhaustNormal, 0x67e8f9, 2, 3.0, 6.2);
    }
  }

  private updateAimVisuals(
    phase: PlayPhase,
    aim: AimPreview | null,
    activeSocket: Vec2,
    previewRadius: number | null,
    time: number
  ): void {
    // In SELECT_ROPE phase, show a soft pulsing preview ring if hovering a rope spool
    if (phase === 'SELECT_ROPE') {
      if (previewRadius !== null && previewRadius > 0.5) {
        this.aimGroup.visible = true;
        this.rangeRing.visible = true;
        this.rangeRing.position.set(activeSocket.x, activeSocket.y, 0);
        this.rangeRing.scale.setScalar(previewRadius);
        this.rangeRing.rotation.z = time * 0.25;
        this.rangeRingMat.color.setHex(COLORS.ACTIVE_LEG_BRIGHT);
        this.rangeRingMat.dashSize = 0.34 / previewRadius;
        this.rangeRingMat.gapSize = 0.24 / previewRadius;
        this.rangeRingMat.opacity = 0.48 + Math.sin(time * 7) * 0.12;
        this.aimLine.visible = false;
        this.hangPreviewLine.visible = false;
        this.hangPreviewEndDot.visible = false;
        this.snapMarker.visible = false;
        this.crosshairGroup.visible = false;
      } else {
        this.aimGroup.visible = false;
      }
      return;
    }

    const showAim =
      aim !== null &&
      (phase === 'TWO_LEGS' || phase === 'SWINGING' || phase === 'ONE_LEG_FREE');

    this.aimGroup.visible = showAim;
    if (!showAim || !aim) return;

    const isSwinging = phase === 'SWINGING';
    const radius = Math.max(0.5, aim.maxLength);

    // Dynamic range ring drawn to exact selected rope length (direct tether reach!)
    this.rangeRing.visible = true;
    this.rangeRing.position.set(aim.origin.x, aim.origin.y, 0);
    this.rangeRing.scale.setScalar(radius);
    this.rangeRing.rotation.z = time * (isSwinging ? 0.38 : 0.14);
    this.rangeRingMat.color.setHex(COLORS.ACTIVE_LEG);
    this.rangeRingMat.dashSize = 0.36 / radius;
    this.rangeRingMat.gapSize = 0.26 / radius;
    this.rangeRingMat.opacity = isSwinging ? 0.58 : 0.42;

    // Color coding by shot mode:
    // - Pink: direct rock hit inside circle
    // - Golden-amber: catch & merge with hanging rope (or other rope) inside circle
    // - Cyan: detached rope arrow flying beyond circle to hang from distant rock!
    // - Crimson: arrow flying off into void (no rock hit)
    const isMerge = aim.hitKind === 'hanging_rope' || aim.hitKind === 'rope';
    const isArrowRock = aim.hitKind === 'arrow_rock';
    const isArrowMiss = aim.hitKind === 'arrow_miss';
    const sightColor = isMerge
      ? COLORS.MERGED_ROPE
      : isArrowRock
        ? COLORS.SUPPORT_LEG
        : isArrowMiss
          ? COLORS.DANGER_ROPE
          : COLORS.ACTIVE_LEG_BRIGHT;

    this.aimLine.visible = true;
    const endPt = aim.hasValidHit ? aim.hitPoint : aim.rayEnd;
    const linePos = this.aimLineGeo.attributes.position as THREE.BufferAttribute;
    linePos.setXYZ(0, aim.origin.x, aim.origin.y, 0.24);
    linePos.setXYZ(1, endPt.x, endPt.y, 0.24);
    linePos.needsUpdate = true;
    this.aimLine.computeLineDistances();

    this.aimLineMat.color.setHex(sightColor);
    this.aimLineMat.opacity = aim.hasValidHit ? (isSwinging ? 0.9 : 0.68) : 0.42;

    // Ghost drop preview showing exactly how far down an arrow-shot rope will hang from the distant rock!
    this.hangPreviewLine.visible = isArrowRock;
    this.hangPreviewEndDot.visible = isArrowRock;
    if (isArrowRock) {
      const hPos = this.hangPreviewGeo.attributes.position as THREE.BufferAttribute;
      hPos.setXYZ(0, aim.hitPoint.x, aim.hitPoint.y, 0.25);
      hPos.setXYZ(1, aim.hitPoint.x, aim.hitPoint.y - aim.maxLength, 0.25);
      hPos.needsUpdate = true;
      this.hangPreviewLine.computeLineDistances();
      this.hangPreviewEndDot.position.set(aim.hitPoint.x, aim.hitPoint.y - aim.maxLength, 0.27);
    }

    // Snap target diamond on rock / hanging rope / distant arrow landing spot
    this.snapMarker.visible = aim.hasValidHit;
    if (aim.hasValidHit) {
      this.snapMarker.position.set(aim.hitPoint.x, aim.hitPoint.y, 0.28);
      const s = (isMerge ? 1.28 : isArrowRock ? 1.15 : 1.0) + Math.sin(time * 10) * 0.15;
      this.snapMarker.scale.setScalar(s);
      this.snapMarker.rotation.z = time * (isMerge ? 3.2 : 1.8);
      this.snapMarkerMat.color.setHex(sightColor);
    }

    // Crosshair at cursor/touch
    this.crosshairGroup.visible = true;
    this.crosshairGroup.position.set(aim.crosshair.x, aim.crosshair.y, 0.32);
    this.crosshairGroup.rotation.z = isSwinging ? Math.sin(time * 9) * 0.18 : 0;
    this.crosshairGroup.scale.setScalar(isSwinging ? 1.15 : 1.0);
    this.crosshairMat.color.setHex(sightColor);
    this.crosshairXGroup.visible = isArrowMiss;
  }

  private updateParticles(dt: number): void {
    const color = new THREE.Color();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.dummyObj.position.set(0, -9999, 0);
        this.dummyObj.scale.setScalar(0.0001);
        this.dummyObj.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummyObj.position.set(0, -9999, 0);
        this.dummyObj.scale.setScalar(0.0001);
        this.dummyObj.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }

      p.vel.y -= 10 * dt;
      p.pos.addScaledVector(p.vel, dt);

      const t = p.life / p.maxLife;
      this.dummyObj.position.copy(p.pos);
      this.dummyObj.rotation.set(p.life * 8, p.life * 6, 0);
      this.dummyObj.scale.setScalar(p.size * t);
      this.dummyObj.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummyObj.matrix);

      color.copy(p.color);
      this.particleMesh.setColorAt(i, color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateDust(time: number, dt: number): void {
    const centerX = this.camPos.x;
    const centerY = this.camPos.y;
    for (let i = 0; i < this.dustData.length; i++) {
      const d = this.dustData[i];
      d.y += d.speed * dt;
      if (d.y > centerY + 15) d.y = centerY - 15;
      if (d.y < centerY - 15) d.y = centerY + 15;
      if (d.x > centerX + 10) d.x = centerX - 10;
      if (d.x < centerX - 10) d.x = centerX + 10;

      this.dummyObj.position.set(
        d.x + Math.sin(time * 0.8 + d.phase) * 0.35,
        d.y,
        d.z
      );
      this.dummyObj.rotation.set(time * 0.4 + d.phase, time * 0.3, 0);
      this.dummyObj.scale.setScalar(0.8 + Math.sin(time * 2 + d.phase) * 0.25);
      this.dummyObj.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
