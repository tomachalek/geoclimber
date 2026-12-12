import * as THREE from 'three';
import { BIOMES, COLORS, PHYSICS } from './constants';
import { getSocketWorldPos } from './physics';
import type {
  AimPreview,
  BatteryCell,
  FossilProp,
  LegId,
  PlayPhase,
  RobotState,
  RockChunk,
  SurfaceCampInfo,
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
  private readonly baseColor: THREE.Color;
  private readonly warnColor = new THREE.Color(COLORS.WARN_ROPE);
  private readonly dangerColor = new THREE.Color(COLORS.DANGER_ROPE);
  private readonly workColor = new THREE.Color();

  constructor(colorHex: number) {
    this.baseColor = new THREE.Color(colorHex);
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
      emissive: colorHex,
      emissiveIntensity: 0.85,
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
      emissive: colorHex,
      emissiveIntensity: 1.15,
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

    // Rope thins down as health wears from stretching & rock abrasion!
    const thick = thread.thicknessScale || 1.0;
    const healthNorm =
      thread.status === 'ATTACHED' ? Math.max(0, Math.min(1, thread.health / 100)) : 1;
    const healthScale = 0.26 + 0.74 * healthNorm;

    let sag = 0;
    let radius = (isActive ? 0.068 : 0.054) * thick * healthScale;
    let glow = isActive ? 1.15 + Math.sin(time * 8) * 0.28 : 0.65;

    if (thread.status === 'ATTACHED') {
      if (thread.stretchRatio < 0.98) {
        const slack = Math.max(0, thread.restLength - dist);
        sag = Math.min(1.1, slack * 0.42);
      } else {
        const stretchOver = Math.max(0, thread.stretchRatio - 1);
        radius = Math.max(0.016, (isActive ? 0.068 : 0.054) * thick * healthScale - stretchOver * 0.025);
        glow = Math.min(2.3, (isActive ? 1.2 : 0.75) + stretchOver * 1.6);
      }
    } else {
      // SHOOTING zip
      radius = 0.07 * thick;
      glow = 1.65;
    }

    // Each rope keeps its own distinctive Blue (Left) or Green (Right) color!
    // Active leg pulses slightly brighter; low health or abrasion blends toward warning amber/crimson.
    this.workColor.copy(this.baseColor);
    if (thread.status === 'ATTACHED') {
      if (thread.health < 25) {
        const flash = 0.5 + 0.5 * Math.sin(time * 24);
        this.workColor.lerp(this.dangerColor, 0.72 + flash * 0.28);
        glow = 1.3 + flash * 0.95;
      } else if (thread.health < 45 || thread.isAbrading) {
        const flicker = thread.isAbrading ? 0.5 + 0.5 * Math.sin(time * 28) : 0.25;
        this.workColor.lerp(
          thread.isAbrading ? this.dangerColor : this.warnColor,
          0.45 + flicker * 0.35
        );
        glow = 1.1 + flicker * 0.65;
      }
    }

    this.tubeMat.emissiveIntensity = glow;
    this.tubeMat.emissive.copy(this.workColor);
    this.anchorPadMat.emissive.copy(this.workColor);
    this.anchorPadMat.emissiveIntensity = isActive || thread.health < 45 ? 1.55 : 0.95;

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
  private readonly lavaLight: THREE.PointLight;
  private readonly fog: THREE.FogExp2;

  // Rising volcanic molten lava volume & rising embers
  private readonly lavaGroup = new THREE.Group();
  private readonly lavaTexture: THREE.CanvasTexture;
  private readonly lavaSurfaceGeo: THREE.PlaneGeometry;
  private readonly lavaFrontGeo: THREE.PlaneGeometry;
  private readonly lavaCrestGeo: THREE.PlaneGeometry;
  private readonly lavaEmberMesh: THREE.InstancedMesh;
  private readonly lavaEmbers: Array<{ xOff: number; yOff: number; z: number; speed: number; phase: number; size: number }> = [];

  private readonly chunkMeshes = new Map<number, THREE.Group>();
  private readonly bottleMeshes = new Map<number, THREE.Group>();
  private readonly backWallGroup = new THREE.Group();

  // Surface scientific research tent & happy scientist
  private surfaceCampGroup: THREE.Group | null = null;
  private scientistGroup: THREE.Group | null = null;
  private scientistLeftArm: THREE.Group | null = null;
  private scientistRightArm: THREE.Group | null = null;
  private surfaceCampInfo: SurfaceCampInfo | null = null;
  private surfaceY = 95;

  // Cute robot parts
  private readonly robotGroup = new THREE.Group();
  private readonly robotBodyMat: THREE.MeshStandardMaterial;
  private readonly leftPodRing: THREE.Mesh;
  private readonly rightPodRing: THREE.Mesh;
  private readonly leftPodRingMat: THREE.MeshStandardMaterial;
  private readonly rightPodRingMat: THREE.MeshStandardMaterial;
  private readonly activeHalo: THREE.Mesh;
  private readonly activeHaloMat: THREE.MeshBasicMaterial;
  private readonly antennaGroup = new THREE.Group();
  private readonly antennaTipMat: THREE.MeshStandardMaterial;
  private readonly leftEyeGroup = new THREE.Group();
  private readonly rightEyeGroup = new THREE.Group();
  private readonly leftPupil = new THREE.Group();
  private readonly rightPupil = new THREE.Group();
  private readonly sampleBottleGroup = new THREE.Group();
  private readonly bioCoreMesh: THREE.Mesh;
  private sampleSwayAngle = 0;
  private winchSparkCooldown = 0;
  private abradeSparkCooldown = 0;

  // Elastic threads
  private readonly threadMeshes: Record<LegId, ElasticThreadMesh>;

  // Aiming visuals (bold natural-length dashes + thin stretch-tail dashed line — zero circles!)
  private readonly aimGroup = new THREE.Group();
  private readonly boldDashMesh: THREE.InstancedMesh;
  private readonly boldDashMat: THREE.MeshBasicMaterial;
  private readonly boldDashCount = 24;
  private readonly lengthTickMesh: THREE.Mesh;
  private readonly lengthTickMat: THREE.MeshBasicMaterial;
  private readonly aimLine: THREE.Line;
  private readonly aimLineMat: THREE.LineDashedMaterial;
  private readonly aimLineGeo: THREE.BufferGeometry;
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

    this.lavaLight = new THREE.PointLight(0xff4d1a, 5.5, 19, 1.35);
    this.lavaLight.position.set(0, PHYSICS.LAVA_START_Y + 1.6, 1.4);
    this.scene.add(this.lavaLight);

    // Deep chimney background strata
    this.buildBackWall();
    this.scene.add(this.backWallGroup);

    // Rising molten volcanic lava volume (clipped naturally by rock walls in front at z=+0.14!)
    const lava = this.buildLavaVolume();
    this.lavaTexture = lava.texture;
    this.lavaSurfaceGeo = lava.surfaceGeo;
    this.lavaFrontGeo = lava.frontGeo;
    this.lavaCrestGeo = lava.crestGeo;
    this.lavaEmberMesh = lava.emberMesh;
    this.scene.add(this.lavaGroup);
    this.scene.add(this.lavaEmberMesh);

    // Cute box robot
    const robotMats = this.buildRobot();
    this.robotBodyMat = robotMats.bodyMat;
    this.leftPodRing = robotMats.leftRing;
    this.rightPodRing = robotMats.rightRing;
    this.leftPodRingMat = robotMats.leftRingMat;
    this.rightPodRingMat = robotMats.rightRingMat;
    this.activeHalo = robotMats.activeHalo;
    this.activeHaloMat = robotMats.activeHaloMat;
    this.antennaTipMat = robotMats.antennaTipMat;
    this.bioCoreMesh = robotMats.bioCoreMesh;
    this.scene.add(this.robotGroup);

    // Elastic threads: Left = Sky Blue, Right = Emerald Green!
    this.threadMeshes = {
      L: new ElasticThreadMesh(COLORS.LEFT_LEG),
      R: new ElasticThreadMesh(COLORS.RIGHT_LEG),
    };
    this.scene.add(this.threadMeshes.L.group);
    this.scene.add(this.threadMeshes.R.group);

    // Aiming visuals (bold natural-length dashes + thin stretch-excess line + crosshair)
    const aim = this.buildAimVisuals();
    this.boldDashMesh = aim.boldDashMesh;
    this.boldDashMat = aim.boldDashMat;
    this.lengthTickMesh = aim.lengthTickMesh;
    this.lengthTickMat = aim.lengthTickMat;
    this.aimLine = aim.aimLine;
    this.aimLineMat = aim.aimLineMat;
    this.aimLineGeo = aim.aimLineGeo;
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

  public worldToScreen(worldPos: Vec2): Vec2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.hitVec.set(worldPos.x, worldPos.y, 0.25);
    this.hitVec.project(this.camera);
    return {
      x: rect.left + (this.hitVec.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this.hitVec.y * 0.5 + 0.5) * rect.height,
    };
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

    if (this.surfaceCampGroup) {
      this.disposeGroup(this.surfaceCampGroup);
      this.scene.remove(this.surfaceCampGroup);
      this.surfaceCampGroup = null;
      this.scientistGroup = null;
      this.scientistLeftArm = null;
      this.scientistRightArm = null;
      this.surfaceCampInfo = null;
    }
  }

  public setSurfaceCamp(camp: SurfaceCampInfo): void {
    this.surfaceY = camp.y;
    this.surfaceCampInfo = camp;
    if (this.surfaceCampGroup) {
      this.disposeGroup(this.surfaceCampGroup);
      this.scene.remove(this.surfaceCampGroup);
    }
    this.surfaceCampGroup = this.buildSurfaceCampMesh(camp);
    this.scene.add(this.surfaceCampGroup);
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

      for (const cell of chunk.batteries) {
        if (!cell.collected) {
          activeBottleIds.add(cell.id);
          if (!this.bottleMeshes.has(cell.id)) {
            const bMesh = this.buildBatteryMesh(cell);
            this.bottleMeshes.set(cell.id, bMesh);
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

  private buildBatteryMesh(cell: BatteryCell): THREE.Group {
    const g = new THREE.Group();
    g.position.set(cell.x, cell.y, 0.08);
    g.userData = { baseY: cell.y, phase: cell.phase };

    const capMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.35,
      metalness: 0.72,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xa7f3d0,
      emissive: COLORS.BATTERY_CORE,
      emissiveIntensity: 1.4,
      roughness: 0.15,
      metalness: 0.12,
    });
    const terminalMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.7,
    });

    // Battery power cell cylinder + metallic + terminal cap
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.5, 10), coreMat);
    g.add(body);

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 10), capMat);
    topCap.position.y = 0.29;
    g.add(topCap);

    const terminal = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.09, 8), terminalMat);
    terminal.position.y = 0.38;
    g.add(terminal);

    const bottomCap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 10), capMat);
    bottomCap.position.y = -0.29;
    g.add(bottomCap);

    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.BATTERY_GLOW,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.49, 20), haloMat);
    g.add(halo);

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
    activeLeg: LegId,
    phase: PlayPhase,
    aim: AimPreview | null,
    winchActive: boolean,
    spineAheadX: number,
    zoomLevel: number,
    lavaY: number,
    dt: number,
    time: number
  ): void {
    // 1. Update atmosphere: transitions from deep subterranean strata to bright daylight at the surface!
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

    // Brighten smoothly into alpine sunlit sky as GEO-07 approaches the surface borehole!
    const daylightBlend = Math.max(
      0,
      Math.min(1, (robot.pos.y - (this.surfaceY - 22)) / 22)
    );
    const daySmooth = daylightBlend * daylightBlend * (3 - 2 * daylightBlend);
    if (daySmooth > 0.001) {
      this.currentFogColor.lerp(new THREE.Color(0x7cc4fa), daySmooth);
      this.currentAmbientSky.lerp(new THREE.Color(0xeef6ff), daySmooth);
      this.currentRimColor.lerp(new THREE.Color(0xfde68a), daySmooth);
    }

    (this.scene.background as THREE.Color).copy(this.currentFogColor);
    this.fog.color.copy(this.currentFogColor);
    this.fog.density =
      (0.021 * (1 - daySmooth * 0.62)) / Math.sqrt(Math.max(0.85, zoomLevel));
    this.ambientLight.color.copy(this.currentAmbientSky);
    this.ambientLight.intensity = 1.05 + daySmooth * 0.65;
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

    // Keep key light & background strata centered on curving fissure (clamped below surface so open sky shines above!)
    this.keyLight.position.set(this.camPos.x + 7, this.camPos.y + 12, 16);
    this.keyLight.target.position.set(this.camPos.x, this.camPos.y, 0);
    this.keyLight.target.updateMatrixWorld();

    this.backWallGroup.position.x = Math.floor(this.camPos.x / 6.8) * 6.8;
    // Top of backWall plane is at local y = +75 -> clamp its center <= surfaceY - 75 so daylight sky appears cleanly above surfaceY!
    const maxBackWallY = this.surfaceY - 75;
    this.backWallGroup.position.y = Math.min(maxBackWallY, Math.floor(this.camPos.y / 12) * 12);

    // Animate the happy scientist at the surface research tent!
    this.updateScientistAnimation(robot, phase, dt, time);

    // 3. Update cute robot transform, expressive face & winch motor FX
    this.updateRobotVisual(robot, threads, activeLeg, phase, aim, winchActive, dt, time);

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
          this.spawnBurst(th.abradePoint, { x: 0, y: 1 }, COLORS.WARN_ROPE, 2, 1.5, 4.2);
          this.abradeSparkCooldown = 0.075;
        }
      }
    }

    // 5. Animate collectible fuel canisters
    for (const [, bGroup] of this.bottleMeshes) {
      const baseY = bGroup.userData.baseY as number;
      const bPhase = bGroup.userData.phase as number;
      bGroup.position.y = baseY + Math.sin(time * 2.8 + bPhase) * 0.16;
      bGroup.rotation.y = time * 1.5 + bPhase;
    }

    // 6. Update crosshair and bold+thin aim line colored to match the active leg!
    this.updateAimVisuals(activeLeg, phase, aim, time);

    // 7. Update rising volcanic lava volume, under-lighting, and glowing embers
    this.updateLavaVisual(lavaY, robot.pos.x, time, dt);

    // 8. Update particles & ambient floating dust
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
    activeHaloMat: THREE.MeshBasicMaterial;
    antennaTipMat: THREE.MeshStandardMaterial;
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
      emissive: COLORS.LEFT_LEG,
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
      emissive: COLORS.LEFT_LEG,
      emissiveIntensity: 1.5,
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
      emissive: COLORS.RIGHT_LEG,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const rightRing = new THREE.Mesh(ringGeo, rightRingMat);
    rightRing.position.set(PHYSICS.SOCKET_R.x + 0.12, PHYSICS.SOCKET_R.y, 0);
    this.robotGroup.add(rightRing);

    // Pulsing halo ring around the currently active shoulder pod (matches that hand's Blue/Green color!)
    const activeHaloMat = new THREE.MeshBasicMaterial({
      color: COLORS.LEFT_LEG_BRIGHT,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const activeHalo = new THREE.Mesh(new THREE.RingGeometry(0.19, 0.26, 20), activeHaloMat);
    activeHalo.position.set(PHYSICS.SOCKET_L.x - 0.1, PHYSICS.SOCKET_L.y, 0.45);
    this.robotGroup.add(activeHalo);

    return {
      bodyMat,
      leftRing,
      rightRing,
      leftRingMat,
      rightRingMat,
      activeHalo,
      activeHaloMat,
      antennaTipMat,
      bioCoreMesh,
    };
  }

  private buildChunkMesh(chunk: RockChunk): THREE.Group {
    const group = new THREE.Group();
    if (chunk.leftPoints.length < 2 || chunk.rightPoints.length < 2) {
      return group;
    }

    // Vertex-colored geological strata material (transitions smoothly: bedrock -> fossil limestone -> gravel -> topsoil!)
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.06,
      flatShading: true,
    });

    const islandMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.1,
      flatShading: true,
    });

    const extrudeOpts: THREE.ExtrudeGeometryOptions = {
      depth: 4.8,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.03,
      bevelSegments: 2,
      curveSegments: 1,
    };

    const topPad = chunk.isSurfaceChunk ? 0 : 0.15;

    // Left wall 3D solid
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
    leftShape.lineTo(outerLeftX, chunk.yEnd + topPad);
    leftShape.closePath();

    const leftGeo = new THREE.ExtrudeGeometry(leftShape, extrudeOpts);
    leftGeo.translate(0, 0, -4.8);
    this.roughenExtrudedFaces(leftGeo, chunk.id * 17 + 1);
    this.applyStrataVertexColors(leftGeo, false);
    const leftMesh = new THREE.Mesh(leftGeo, rockMat);
    group.add(leftMesh);

    // Right wall 3D solid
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
    rightShape.lineTo(outerRightX, chunk.yEnd + topPad);
    rightShape.closePath();

    const rightGeo = new THREE.ExtrudeGeometry(rightShape, extrudeOpts);
    rightGeo.translate(0, 0, -4.8);
    this.roughenExtrudedFaces(rightGeo, chunk.id * 17 + 2);
    this.applyStrataVertexColors(rightGeo, false);
    const rightMesh = new THREE.Mesh(rightGeo, rockMat);
    group.add(rightMesh);

    // Optional central rock islands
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
      this.applyStrataVertexColors(iGeo, true);
      const iMesh = new THREE.Mesh(iGeo, islandMat);
      group.add(iMesh);
    }

    // Embedded geological props: dinosaur skeletons, skulls, ammonites, gravel cobbles, roots, crystals!
    for (const fossil of chunk.fossils) {
      group.add(this.buildFossilMesh(fossil));
    }

    return group;
  }

  /** Paints rich geological strata layers (basalt bedrock -> fossil limestone -> gravel -> rich topsoil) across rock vertices */
  private applyStrataVertexColors(geo: THREE.BufferGeometry, isIsland: boolean): void {
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const cAlt = new THREE.Color();
    const surfaceY = Math.max(20, this.surfaceY);

    const bedrockA = new THREE.Color(0x323b4f);
    const bedrockB = new THREE.Color(0x47536b);
    const sedimentA = new THREE.Color(0x8c6d52);
    const sedimentB = new THREE.Color(0xb09070);
    const gravelA = new THREE.Color(0x706960);
    const gravelB = new THREE.Color(0x8e8477);
    const soilA = new THREE.Color(0x5b3d2a);
    const soilB = new THREE.Color(0x3b2619);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);

      // Gently undulating horizontal strata wave
      const waveY = y + Math.sin(x * 0.28) * 0.85 + Math.cos(x * 0.11 + 1.2) * 0.55;
      const frac = Math.max(0, Math.min(1, waveY / surfaceY));
      const band = 0.5 + 0.5 * Math.sin(waveY * 1.9 + Math.sin(x * 0.45) * 0.7);
      const hash = Math.sin(x * 23.17 + y * 51.73 + z * 11.3) * 43758.5453;
      const grit = hash - Math.floor(hash);

      if (frac < 0.28) {
        c.copy(bedrockA).lerp(bedrockB, band * 0.75 + grit * 0.25);
      } else if (frac < 0.34) {
        const blend = (frac - 0.28) / 0.06;
        c.copy(bedrockA).lerp(bedrockB, band);
        cAlt.copy(sedimentA).lerp(sedimentB, band);
        c.lerp(cAlt, blend);
      } else if (frac < 0.6) {
        c.copy(sedimentA).lerp(sedimentB, band * 0.8 + grit * 0.2);
      } else if (frac < 0.66) {
        const blend = (frac - 0.6) / 0.06;
        c.copy(sedimentA).lerp(sedimentB, band);
        cAlt.copy(gravelA).lerp(gravelB, grit);
        c.lerp(cAlt, blend);
      } else if (frac < 0.82) {
        // Gravel layer gets mottled cobble-speckled tones
        c.copy(gravelA).lerp(gravelB, grit * 0.75 + band * 0.25);
      } else if (frac < 0.87) {
        const blend = (frac - 0.82) / 0.05;
        c.copy(gravelA).lerp(gravelB, grit);
        cAlt.copy(soilA).lerp(soilB, band);
        c.lerp(cAlt, blend);
      } else {
        c.copy(soilA).lerp(soilB, band * 0.65 + grit * 0.35);
      }

      // Slightly darken deeper z recesses for richer 3D relief
      const depthShade = z < -1.0 ? 0.76 : isIsland ? 0.88 : 1.0;
      colors[i * 3] = c.r * depthShade;
      colors[i * 3 + 1] = c.g * depthShade;
      colors[i * 3 + 2] = c.b * depthShade;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  /** Builds charming embedded 3D fossils & geological details framed on the cut-away cliff face */
  private buildFossilMesh(prop: FossilProp): THREE.Group {
    const g = new THREE.Group();
    g.position.set(prop.x, prop.y, 0.17);
    g.rotation.z = prop.rotation;
    g.scale.set(prop.flipX ? -prop.scale : prop.scale, prop.scale, prop.scale);

    const boneMat = new THREE.MeshStandardMaterial({
      color: 0xefe5d1,
      roughness: 0.72,
      metalness: 0.04,
      flatShading: true,
    });
    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x2c221b,
      roughness: 0.95,
    });

    if (prop.kind === 'dino_skeleton') {
      // Curved dinosaur spine (8 vertebrae) + ribcage + cute blocky skull!
      for (let i = 0; i < 8; i++) {
        const t = i / 7;
        const sx = -1.25 + t * 2.15;
        const sy = Math.sin(t * Math.PI) * 0.35;
        const v = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.14), boneMat);
        v.position.set(sx, sy, 0);
        v.rotation.z = Math.cos(t * Math.PI) * 0.3;
        g.add(v);

        // Arched rib pairs along torso
        if (i >= 2 && i <= 6) {
          const ribLen = 0.56 - Math.abs(i - 4) * 0.08;
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.08, ribLen, 0.1), boneMat);
          rib.position.set(sx, sy - ribLen * 0.52, 0.01);
          rib.rotation.z = -0.18 + (i - 4) * 0.06;
          g.add(rib);
        }
      }
      // Tail vertebrae
      for (let i = 1; i <= 3; i++) {
        const tail = new THREE.Mesh(
          new THREE.BoxGeometry(0.18 - i * 0.03, 0.11 - i * 0.015, 0.1),
          boneMat
        );
        tail.position.set(-1.25 - i * 0.22, -i * 0.08, 0);
        tail.rotation.z = 0.25;
        g.add(tail);
      }
      // Cute T-Rex skull at the front!
      const skull = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.38, 0.16), boneMat);
      skull.position.set(1.18, 0.22, 0.02);
      skull.rotation.z = -0.12;
      g.add(skull);

      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.14), boneMat);
      jaw.position.set(1.14, -0.05, 0.02);
      jaw.rotation.z = -0.25;
      g.add(jaw);

      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.18), darkSocketMat);
      eye.position.set(1.12, 0.27, 0.03);
      g.add(eye);
    } else if (prop.kind === 'dino_skull') {
      // Prominent fossilized dinosaur skull with eye orbit & teeth!
      const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.52, 0.18), boneMat);
      cranium.position.set(0, 0.12, 0);
      g.add(cranium);

      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.32, 0.16), boneMat);
      snout.position.set(0.62, 0.04, 0);
      g.add(snout);

      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.18, 0.15), boneMat);
      jaw.position.set(0.32, -0.26, 0);
      jaw.rotation.z = -0.16;
      g.add(jaw);

      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.2), darkSocketMat);
      eye.position.set(-0.08, 0.18, 0.02);
      g.add(eye);

      // Tiny ivory teeth
      for (let t = 0; t < 4; t++) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 4), boneMat);
        tooth.rotation.z = Math.PI;
        tooth.position.set(0.34 + t * 0.16, -0.11, 0.03);
        g.add(tooth);
      }
    } else if (prop.kind === 'ammonite') {
      // Spiral ammonite fossil shell
      const shellMat = new THREE.MeshStandardMaterial({
        color: 0xe5d3b3,
        roughness: 0.65,
        flatShading: true,
      });
      for (let i = 0; i < 14; i++) {
        const a = i * 0.58;
        const rad = 0.08 + i * 0.042;
        const seg = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.075 + i * 0.011, 0),
          shellMat
        );
        seg.position.set(Math.cos(a) * rad, Math.sin(a) * rad, 0);
        g.add(seg);
      }
    } else if (prop.kind === 'pebble_cluster') {
      // Rounded gravel cobbles & stones embedded in the conglomerate layer
      const palette = [0x9e9589, 0x7c746a, 0xb7a996, 0x5c5750, 0x8d7968];
      for (let i = 0; i < 6; i++) {
        const pMat = new THREE.MeshStandardMaterial({
          color: palette[i % palette.length],
          roughness: 0.88,
          flatShading: true,
        });
        const r = 0.18 + ((i * 37) % 10) * 0.026;
        const pebble = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), pMat);
        const angle = (i / 6) * Math.PI * 2 + 0.4;
        const dist = i === 0 ? 0 : 0.35 + (i % 3) * 0.22;
        pebble.position.set(Math.cos(angle) * dist, Math.sin(angle) * dist * 0.72, 0);
        pebble.scale.set(1.25, 0.85, 0.45);
        g.add(pebble);
      }
    } else if (prop.kind === 'crystal_vein') {
      // Deep-core mineral crystal cluster
      const cMat = new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.45,
        roughness: 0.2,
        metalness: 0.2,
        flatShading: true,
      });
      for (let i = -2; i <= 2; i++) {
        const h = 0.55 - Math.abs(i) * 0.09;
        const shard = new THREE.Mesh(new THREE.ConeGeometry(0.11, h, 5), cMat);
        shard.position.set(i * 0.16, 0, 0);
        shard.rotation.z = -i * 0.28;
        g.add(shard);
      }
    } else if (prop.kind === 'root_cluster') {
      // Earthy plant & tree roots snaking through the rich topsoil layer
      const rootMat = new THREE.MeshStandardMaterial({
        color: 0x4b3321,
        roughness: 0.92,
      });
      for (let i = -1; i <= 1; i++) {
        const root = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.025, 1.35, 6), rootMat);
        root.position.set(i * 0.34, 0, 0);
        root.rotation.z = i * 0.38;
        g.add(root);
      }
    }

    return g;
  }

  /** Builds the surface grass plateau, arched scientific research tent, and the happy waiting scientist! */
  private buildSurfaceCampMesh(camp: SurfaceCampInfo): THREE.Group {
    const g = new THREE.Group();
    const { centerX, y, holeHalfWidth, tentHalfWidth, tentPeakY, scientistX } = camp;

    // 1. Lush surface green grass turf caps on both sides of the borehole
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0x4c8c4a,
      roughness: 0.88,
      flatShading: true,
    });
    const slabW = 34;
    const leftGrass = new THREE.Mesh(new THREE.BoxGeometry(slabW, 0.42, 6.2), grassMat);
    leftGrass.position.set(centerX - holeHalfWidth - slabW * 0.5, y - 0.18, -2.4);
    g.add(leftGrass);

    const rightGrass = new THREE.Mesh(new THREE.BoxGeometry(slabW, 0.42, 6.2), grassMat);
    rightGrass.position.set(centerX + holeHalfWidth + slabW * 0.5, y - 0.18, -2.4);
    g.add(rightGrass);

    // Metallic safety collar framing the borehole rim
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.4,
      metalness: 0.5,
    });
    const leftRim = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 2.2), collarMat);
    leftRim.position.set(centerX - holeHalfWidth - 0.25, y + 0.05, -0.3);
    g.add(leftRim);

    const rightRim = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 2.2), collarMat);
    rightRim.position.set(centerX + holeHalfWidth + 0.25, y + 0.05, -0.3);
    g.add(rightRim);

    // 2. Scientific Expedition Research Tent (geodesic arched truss + insulated white/orange canopy!)
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.35,
      metalness: 0.72,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.55,
      metalness: 0.08,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      roughness: 0.45,
      metalness: 0.1,
    });

    const archHeight = tentPeakY - y;
    const steps = 10;
    const archPts: Vec2[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = Math.PI * (1 - t);
      archPts.push({
        x: centerX + Math.cos(a) * tentHalfWidth,
        y: y + Math.sin(a) * archHeight,
      });
    }

    // Front (z=0, exact attachable truss!) and back (z=-4.4) structural ribs + canopy panels between them
    for (let i = 0; i < archPts.length - 1; i++) {
      const a = archPts[i];
      const b = archPts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segLen = Math.hypot(dx, dy);
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      const rotZ = Math.atan2(dy, dx);

      // Front attachable steel truss beam at z = 0
      const frontBeam = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.08, 0.22, 0.24), frameMat);
      frontBeam.position.set(midX, midY, 0);
      frontBeam.rotation.z = rotZ;
      g.add(frontBeam);

      // Rear steel truss rib
      const backBeam = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.08, 0.22, 0.24), frameMat);
      backBeam.position.set(midX, midY, -4.6);
      backBeam.rotation.z = rotZ;
      g.add(backBeam);

      // Translucent insulated scientific canopy roof slab spanning front to back
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.04, 0.09, 4.7),
        i === 1 || i === steps - 2 ? stripeMat : canopyMat
      );
      panel.position.set(midX, midY + 0.1, -2.3);
      panel.rotation.z = rotZ;
      g.add(panel);
    }

    // Back wall translucent dome screen + interior expedition work lamp
    const domeBackGeo = new THREE.CircleGeometry(1, 20, 0, Math.PI);
    const domeBackMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const domeBack = new THREE.Mesh(domeBackGeo, domeBackMat);
    domeBack.position.set(centerX, y, -4.65);
    domeBack.scale.set(tentHalfWidth, archHeight, 1);
    g.add(domeBack);

    // Overhead glowing scientific LED work lamp bar in tent ceiling
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.35), lampMat);
    lamp.position.set(centerX, tentPeakY - 0.28, -0.4);
    g.add(lamp);

    // Rooftop scientific telemetry dish / beacon
    const beaconMast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.3, 8), frameMat);
    beaconMast.position.set(centerX, tentPeakY + 0.65, -0.5);
    g.add(beaconMast);
    const beaconBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    beaconBulb.position.set(centerX, tentPeakY + 1.35, -0.5);
    g.add(beaconBulb);

    // Scientific equipment crate & sample case inside the tent on the left side
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5, metalness: 0.4 });
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.95, 1.1), crateMat);
    crate.position.set(centerX - 6.2, y + 0.48, -1.2);
    g.add(crate);

    // 3. The Happy Scientist waiting inside the scientific tent to welcome GEO-07!
    const sci = new THREE.Group();
    sci.position.set(scientistX, y, -0.2);

    const coatMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xfcd5b5, roughness: 0.6 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.8 });
    const goggleMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.4,
      roughness: 0.15,
    });

    // Legs
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.72, 8), pantsMat);
    legL.position.set(-0.15, 0.36, 0);
    sci.add(legL);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.72, 8), pantsMat);
    legR.position.set(0.15, 0.36, 0);
    sci.add(legR);

    // White scientific lab coat torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.96, 10), coatMat);
    torso.position.y = 1.16;
    sci.add(torso);

    // Orange field collar stripe
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.29, 0.14, 10), stripeMat);
    collar.position.y = 1.62;
    sci.add(collar);

    // Head + cheerful smile + lab goggles
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 14), skinMat);
    head.position.y = 1.94;
    sci.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat
    );
    hair.position.set(0.02, 1.97, -0.02);
    sci.add(hair);

    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.12), goggleMat);
    goggles.position.set(-0.14, 1.98, 0.16);
    sci.add(goggles);

    // Articulated waving arms
    const buildArm = (xOff: number): THREE.Group => {
      const armPivot = new THREE.Group();
      armPivot.position.set(xOff, 1.52, 0);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.08, 0.62, 8), coatMat);
      sleeve.position.y = -0.28;
      armPivot.add(sleeve);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), skinMat);
      hand.position.y = -0.6;
      armPivot.add(hand);
      return armPivot;
    };

    this.scientistLeftArm = buildArm(-0.36);
    this.scientistRightArm = buildArm(0.36);
    sci.add(this.scientistLeftArm, this.scientistRightArm);

    this.scientistGroup = sci;
    g.add(sci);

    return g;
  }

  private updateScientistAnimation(
    robot: RobotState,
    phase: PlayPhase,
    dt: number,
    time: number
  ): void {
    if (!this.scientistGroup || !this.scientistLeftArm || !this.scientistRightArm || !this.surfaceCampInfo) {
      return;
    }

    const baseY = this.surfaceCampInfo.y;
    const isVictory = phase === 'VICTORY';
    const isNear = robot.pos.y >= baseY - 14;

    if (isVictory) {
      // Happy scientist jumps for joy & walks excitedly toward GEO-07!
      const hop = Math.abs(Math.sin(time * 8.5)) * 0.42;
      this.scientistGroup.position.y = baseY + hop;
      const targetX = Math.max(
        this.surfaceCampInfo.centerX + this.surfaceCampInfo.holeHalfWidth + 0.9,
        Math.min(this.surfaceCampInfo.scientistX, robot.pos.x + 1.4)
      );
      this.scientistGroup.position.x += (targetX - this.scientistGroup.position.x) * Math.min(1, dt * 2.5);
      this.scientistLeftArm.rotation.z = -2.45 + Math.sin(time * 12) * 0.35;
      this.scientistRightArm.rotation.z = 2.45 - Math.sin(time * 12) * 0.35;
    } else if (isNear) {
      // Excitedly waving GEO-07 up out of the borehole!
      this.scientistGroup.position.y = baseY + Math.abs(Math.sin(time * 4.5)) * 0.1;
      this.scientistLeftArm.rotation.z = -2.3 + Math.sin(time * 8.5) * 0.4;
      this.scientistRightArm.rotation.z = 0.25;
    } else {
      this.scientistGroup.position.y = baseY;
      this.scientistLeftArm.rotation.z = -0.18;
      this.scientistRightArm.rotation.z = 0.18;
    }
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

  private buildAimVisuals(): {
    boldDashMesh: THREE.InstancedMesh;
    boldDashMat: THREE.MeshBasicMaterial;
    lengthTickMesh: THREE.Mesh;
    lengthTickMat: THREE.MeshBasicMaterial;
    aimLine: THREE.Line;
    aimLineMat: THREE.LineDashedMaterial;
    aimLineGeo: THREE.BufferGeometry;
    snapMarker: THREE.Group;
    snapMarkerMat: THREE.MeshBasicMaterial;
    crosshairMat: THREE.MeshBasicMaterial;
  } {
    // Bold glowing dashed bars representing the natural unstretched length of the next rope!
    const dashGeo = new THREE.PlaneGeometry(1, 0.12);
    const boldDashMat = new THREE.MeshBasicMaterial({
      color: COLORS.LEFT_LEG_BRIGHT,
      transparent: true,
      opacity: 0.82,
    });
    const boldDashMesh = new THREE.InstancedMesh(dashGeo, boldDashMat, this.boldDashCount);
    boldDashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    boldDashMesh.frustumCulled = false;
    this.aimGroup.add(boldDashMesh);

    // Crisp perpendicular divider tick at exact naturalLength when stretching further
    const lengthTickMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    const lengthTickMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.34), lengthTickMat);
    lengthTickMesh.position.z = 0.27;
    lengthTickMesh.visible = false;
    this.aimGroup.add(lengthTickMesh);

    // Thin dashed line continuing from naturalLength out to the target/cursor!
    const aimLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0.24),
      new THREE.Vector3(1, 1, 0.24),
    ]);
    const aimLineMat = new THREE.LineDashedMaterial({
      color: COLORS.LEFT_LEG,
      dashSize: 0.22,
      gapSize: 0.22,
      transparent: true,
      opacity: 0.58,
    });
    const aimLine = new THREE.Line(aimLineGeo, aimLineMat);
    aimLine.computeLineDistances();
    this.aimGroup.add(aimLine);

    // Snap target diamond on the exact rock impact point
    const snapMarker = new THREE.Group();
    const snapMarkerMat = new THREE.MeshBasicMaterial({
      color: COLORS.LEFT_LEG_BRIGHT,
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
      boldDashMesh,
      boldDashMat,
      lengthTickMesh,
      lengthTickMat,
      aimLine,
      aimLineMat,
      aimLineGeo,
      snapMarker,
      snapMarkerMat,
      crosshairMat,
    };
  }

  private updateRobotVisual(
    robot: RobotState,
    threads: Record<LegId, ThreadState>,
    activeLeg: LegId,
    phase: PlayPhase,
    aim: AimPreview | null,
    winchActive: boolean,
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
    const isLeft = activeLeg === 'L';
    const activeLegColor = isLeft ? COLORS.LEFT_LEG : COLORS.RIGHT_LEG;
    const activeLegBright = isLeft ? COLORS.LEFT_LEG_BRIGHT : COLORS.RIGHT_LEG_BRIGHT;

    this.antennaTipMat.emissive.setHex(activeLegColor);
    this.antennaGroup.rotation.z = Math.max(-0.55, Math.min(0.55, -robot.vel.x * 0.045 - robot.omega * 0.08));

    const targetSampleSway = Math.max(-0.48, Math.min(0.48, -robot.angle * 0.55 - robot.vel.x * 0.032));
    this.sampleSwayAngle += (targetSampleSway - this.sampleSwayAngle) * Math.min(1, dt * 10);
    this.sampleBottleGroup.rotation.z = this.sampleSwayAngle;
    this.bioCoreMesh.position.y = -0.28 + Math.sin(time * 3.4) * 0.035;
    this.bioCoreMesh.rotation.y = time * 1.8;
    this.bioCoreMesh.scale.setScalar(0.92 + Math.sin(time * 5.0) * 0.12);

    // Distinctive permanent colors per hand: Left = Blue, Right = Green; active hand pulses brighter with halo!
    const pulse = 1.45 + Math.sin(time * 8.5) * 0.55;
    const activeScale = 1.28 + Math.sin(time * 8.5) * 0.14;

    this.leftPodRingMat.emissive.setHex(COLORS.LEFT_LEG);
    this.leftPodRingMat.emissiveIntensity = isLeft ? pulse + 0.45 : 0.55;
    this.leftPodRing.scale.setScalar(isLeft ? activeScale : 0.94);

    this.rightPodRingMat.emissive.setHex(COLORS.RIGHT_LEG);
    this.rightPodRingMat.emissiveIntensity = !isLeft ? pulse + 0.45 : 0.55;
    this.rightPodRing.scale.setScalar(!isLeft ? activeScale : 0.94);

    const showHalo = phase !== 'TITLE' && phase !== 'GAME_OVER' && phase !== 'VICTORY';
    this.activeHalo.visible = showHalo;
    if (showHalo) {
      this.activeHaloMat.color.setHex(activeLegBright);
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

    // Electric winch motor spool FX at attached shoulder sockets!
    const winchingNow =
      winchActive && robot.battery > 0 && phase !== 'TITLE' && phase !== 'GAME_OVER';
    this.winchSparkCooldown -= dt;
    if (winchingNow) {
      if (threads.L.status === 'ATTACHED') {
        this.leftPodRingMat.emissive.setHex(
          threads.L.winchLoad > 0.72 ? COLORS.WARN_ROPE : COLORS.WINCH_GLOW
        );
        this.leftPodRingMat.emissiveIntensity = 2.0 + Math.sin(time * 32) * 0.5;
      }
      if (threads.R.status === 'ATTACHED') {
        this.rightPodRingMat.emissive.setHex(
          threads.R.winchLoad > 0.72 ? COLORS.WARN_ROPE : COLORS.WINCH_GLOW
        );
        this.rightPodRingMat.emissiveIntensity = 2.0 + Math.sin(time * 32) * 0.5;
      }

      if (this.winchSparkCooldown <= 0) {
        this.winchSparkCooldown = 0.06;
        for (const legId of ['L', 'R'] as const) {
          const th = threads[legId];
          if (th.status === 'ATTACHED') {
            const sock = getSocketWorldPos(robot, legId);
            const straining = th.winchLoad > 0.7;
            this.spawnBurst(
              sock,
              { x: legId === 'L' ? -1 : 1, y: 0.4 },
              straining ? COLORS.WARN_ROPE : COLORS.WINCH_GLOW,
              straining ? 3 : 1,
              1.6,
              4.8
            );
          }
        }
      }
    }
  }

  private updateAimVisuals(
    activeLeg: LegId,
    phase: PlayPhase,
    aim: AimPreview | null,
    time: number
  ): void {
    const showAim = aim !== null && (phase === 'TWO_LEGS' || phase === 'SWINGING');

    this.aimGroup.visible = showAim;
    if (!showAim || !aim) return;

    const isSwinging = phase === 'SWINGING';
    const natLen = Math.max(1.0, aim.naturalLength);

    const dx = aim.hitPoint.x - aim.origin.x;
    const dy = aim.hitPoint.y - aim.origin.y;
    const totalDist = Math.max(0.05, Math.hypot(dx, dy));
    const ux = dx / totalDist;
    const uy = dy / totalDist;
    const angle = Math.atan2(uy, ux);

    // Match the dashed aim line directly to the active hand's distinctive color (Blue Left / Green Right), slightly faded!
    // Only turn crimson on instant-crack over-stretch so it's always crystal clear which hand you're reattaching!
    const legBase = activeLeg === 'L' ? COLORS.LEFT_LEG : COLORS.RIGHT_LEG;
    const legBright = activeLeg === 'L' ? COLORS.LEFT_LEG_BRIGHT : COLORS.RIGHT_LEG_BRIGHT;
    const tailColor = aim.willSnapInstantly ? COLORS.DANGER_ROPE : legBase;
    const reticleColor = aim.willSnapInstantly ? COLORS.DANGER_ROPE : legBright;

    // 1. BOLD dashed segment: exact length of this turn's natural rope (0 -> min(totalDist, natLen))
    const boldSpan = Math.min(totalDist, natLen);
    const dashStep = 0.44;
    const dashLen = 0.27;
    let instanceIdx = 0;

    this.boldDashMat.color.setHex(legBright);
    this.boldDashMat.opacity = isSwinging ? 0.86 : 0.72;

    for (let d = 0.22; d < boldSpan - 0.05 && instanceIdx < this.boldDashCount; d += dashStep) {
      const segL = Math.min(dashLen, boldSpan - d);
      if (segL < 0.05) break;
      const mid = d + segL * 0.5;
      this.dummyObj.position.set(aim.origin.x + ux * mid, aim.origin.y + uy * mid, 0.26);
      this.dummyObj.rotation.set(0, 0, angle);
      this.dummyObj.scale.set(segL, isSwinging ? 1.18 : 1.0, 1);
      this.dummyObj.updateMatrix();
      this.boldDashMesh.setMatrixAt(instanceIdx++, this.dummyObj.matrix);
    }

    // Hide unused bold dash instances
    for (let i = instanceIdx; i < this.boldDashCount; i++) {
      this.dummyObj.position.set(0, -9999, 0);
      this.dummyObj.scale.setScalar(0.0001);
      this.dummyObj.updateMatrix();
      this.boldDashMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.boldDashMesh.instanceMatrix.needsUpdate = true;

    // 2. Crisp divider tick + THIN faded dashed line from naturalLength out to target hitPoint
    const hasStretchTail = totalDist > natLen + 0.08;
    this.lengthTickMesh.visible = hasStretchTail;
    this.aimLine.visible = hasStretchTail;

    if (hasStretchTail) {
      const splitX = aim.origin.x + ux * natLen;
      const splitY = aim.origin.y + uy * natLen;
      this.lengthTickMesh.position.set(splitX, splitY, 0.27);
      this.lengthTickMesh.rotation.z = angle;
      this.lengthTickMat.color.setHex(reticleColor);

      const linePos = this.aimLineGeo.attributes.position as THREE.BufferAttribute;
      linePos.setXYZ(0, splitX, splitY, 0.24);
      linePos.setXYZ(1, aim.hitPoint.x, aim.hitPoint.y, 0.24);
      linePos.needsUpdate = true;
      this.aimLine.computeLineDistances();

      this.aimLineMat.color.setHex(tailColor);
      this.aimLineMat.opacity = aim.willSnapInstantly ? 0.58 : isSwinging ? 0.64 : 0.48;
    }

    // 3. Snap target diamond on rock
    this.snapMarker.visible = aim.hasValidHit;
    if (aim.hasValidHit) {
      this.snapMarker.position.set(aim.hitPoint.x, aim.hitPoint.y, 0.28);
      const s = 1.0 + Math.sin(time * 10) * 0.15;
      this.snapMarker.scale.setScalar(s);
      this.snapMarker.rotation.z = time * 1.8;
      this.snapMarkerMat.color.setHex(reticleColor);
    }

    // 4. Crosshair at cursor/touch
    this.crosshairGroup.visible = true;
    this.crosshairGroup.position.set(aim.crosshair.x, aim.crosshair.y, 0.32);
    this.crosshairGroup.rotation.z = isSwinging ? Math.sin(time * 9) * 0.18 : 0;
    this.crosshairGroup.scale.setScalar(isSwinging ? 1.15 : 1.0);
    this.crosshairMat.color.setHex(reticleColor);
    this.crosshairXGroup.visible = aim.willSnapInstantly;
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

  private createLavaTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Deep glowing magma base
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#ff4500');
    grad.addColorStop(0.5, '#ff7b00');
    grad.addColorStop(1, '#e83800');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Bright yellow-white incandescent magma veins (tiled seamlessly)
    ctx.lineCap = 'round';
    for (let i = 0; i < 18; i++) {
      const x0 = (i * 53) % size;
      const y0 = (i * 97) % size;
      const r = 18 + (i % 5) * 10;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          const rg = ctx.createRadialGradient(x0 + ox, y0 + oy, 2, x0 + ox, y0 + oy, r);
          rg.addColorStop(0, 'rgba(255, 240, 140, 0.92)');
          rg.addColorStop(0.45, 'rgba(255, 130, 20, 0.55)');
          rg.addColorStop(1, 'rgba(255, 60, 0, 0)');
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(x0 + ox, y0 + oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Cooled dark volcanic crust islands floating on the molten rock
    for (let i = 0; i < 24; i++) {
      const cx = (i * 71 + 19) % size;
      const cy = (i * 113 + 31) % size;
      const rx = 10 + (i % 4) * 6;
      const ry = 7 + ((i * 3) % 4) * 4;
      const rot = ((i * 47) % 100) * 0.0628;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          ctx.save();
          ctx.translate(cx + ox, cy + oy);
          ctx.rotate(rot);
          ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 14, 6, 0.78)' : 'rgba(95, 20, 8, 0.65)';
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 2.5);
    return tex;
  }

  private createLavaGlowTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 128, 0, 0);
    grad.addColorStop(0, 'rgba(255, 120, 20, 0.68)');
    grad.addColorStop(0.28, 'rgba(255, 68, 12, 0.34)');
    grad.addColorStop(0.68, 'rgba(220, 38, 12, 0.09)');
    grad.addColorStop(1, 'rgba(220, 38, 12, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 128);
    return new THREE.CanvasTexture(canvas);
  }

  private buildLavaVolume(): {
    texture: THREE.CanvasTexture;
    surfaceGeo: THREE.PlaneGeometry;
    frontGeo: THREE.PlaneGeometry;
    crestGeo: THREE.PlaneGeometry;
    emberMesh: THREE.InstancedMesh;
  } {
    const width = 44;
    const segX = 36;
    const depth = 4.65; // Spans z = -4.75 to z = -0.10 (behind rock front bevel at +0.14!)
    const texture = this.createLavaTexture();

    // 1. Churning horizontal top surface crust
    const surfaceGeo = new THREE.PlaneGeometry(width, depth, segX, 6);
    surfaceGeo.rotateX(-Math.PI / 2);
    const surfaceMat = new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xffd8b0,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    surfaceMesh.position.set(0, 0, -2.425);
    surfaceMesh.frustumCulled = false;
    this.lavaGroup.add(surfaceMesh);

    // 2. Deep molten magma body face (extends 48m downward from surface)
    const bodyHeight = 48;
    const frontGeo = new THREE.PlaneGeometry(width, bodyHeight, segX, 1);
    frontGeo.translate(0, -bodyHeight * 0.5, 0);
    const frontMat = new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xd94816,
    });
    const frontMesh = new THREE.Mesh(frontGeo, frontMat);
    frontMesh.position.set(0, 0, -0.1);
    frontMesh.frustumCulled = false;
    this.lavaGroup.add(frontMesh);

    // 3. Incandescent bright molten meniscus strip along the exact lethal top wave edge
    const crestGeo = new THREE.PlaneGeometry(width, 0.32, segX, 1);
    const crestMat = new THREE.MeshBasicMaterial({
      color: COLORS.LAVA_BRIGHT,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const crestMesh = new THREE.Mesh(crestGeo, crestMat);
    crestMesh.position.set(0, 0, -0.07);
    crestMesh.frustumCulled = false;
    this.lavaGroup.add(crestMesh);

    // 4. Rising volcanic heat haze glow above the surface so player feels lava approaching from below
    const glowTex = this.createLavaGlowTexture();
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, 7.2), glowMat);
    glowMesh.position.set(0, 3.6, -0.22);
    glowMesh.frustumCulled = false;
    this.lavaGroup.add(glowMesh);

    this.lavaGroup.position.set(0, PHYSICS.LAVA_START_Y, 0);

    // 5. Rising glowing volcanic embers drifting upward from the lava surface
    const emberCount = 30;
    const emberGeo = new THREE.OctahedronGeometry(0.085, 0);
    const emberMat = new THREE.MeshBasicMaterial({
      color: 0xffb703,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, emberCount);
    emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    emberMesh.frustumCulled = false;

    for (let i = 0; i < emberCount; i++) {
      this.lavaEmbers.push({
        xOff: (Math.random() - 0.5) * 14,
        yOff: Math.random() * 8.5,
        z: -1.8 + Math.random() * 1.9,
        speed: 1.4 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
        size: 0.55 + Math.random() * 0.9,
      });
    }

    return { texture, surfaceGeo, frontGeo, crestGeo, emberMesh };
  }

  private updateLavaVisual(lavaY: number, centerX: number, time: number, dt: number): void {
    this.lavaGroup.position.set(centerX, lavaY, 0);

    // Scroll molten texture slowly for churning magma look
    this.lavaTexture.offset.x = (time * 0.045) % 1;
    this.lavaTexture.offset.y = (time * 0.022) % 1;

    // Undulate the top surface crust, front wall top rim, and bright crest ribbon identically!
    const surfPos = this.lavaSurfaceGeo.attributes.position as THREE.BufferAttribute;
    const frontPos = this.lavaFrontGeo.attributes.position as THREE.BufferAttribute;
    const crestPos = this.lavaCrestGeo.attributes.position as THREE.BufferAttribute;

    const waveAt = (wx: number, wz: number): number =>
      Math.sin(wx * 0.62 + time * 2.4 + wz * 0.45) * 0.12 +
      Math.cos(wx * 1.28 - time * 3.1 + wz * 0.7) * 0.06;

    for (let i = 0; i < surfPos.count; i++) {
      const lx = surfPos.getX(i);
      const lz = surfPos.getZ(i);
      surfPos.setY(i, waveAt(lx + centerX, lz));
    }
    surfPos.needsUpdate = true;

    const cols = 37; // segX + 1
    for (let i = 0; i < cols; i++) {
      const lx = frontPos.getX(i);
      const wy = waveAt(lx + centerX, 2.325);
      frontPos.setY(i, wy);
      crestPos.setY(i, wy + 0.16);
      crestPos.setY(i + cols, wy - 0.16);
    }
    frontPos.needsUpdate = true;
    crestPos.needsUpdate = true;

    // Flickering warm volcanic PointLight riding just above the magma surface
    this.lavaLight.position.set(centerX, lavaY + 1.65, 1.45);
    const flicker = Math.sin(time * 6.3) * 0.75 + Math.sin(time * 14.7) * 0.35;
    this.lavaLight.intensity = 5.4 + flicker;

    // Animate rising embers drifting above the lava surface
    const showEmbers = Math.abs(this.camPos.y - lavaY) < 34;
    this.lavaEmberMesh.visible = showEmbers;
    if (showEmbers) {
      for (let i = 0; i < this.lavaEmbers.length; i++) {
        const e = this.lavaEmbers[i];
        e.yOff += e.speed * dt;
        if (e.yOff > 8.5) {
          e.yOff = 0.05;
          e.xOff = (Math.random() - 0.5) * 13;
        }
        const lifeT = e.yOff / 8.5;
        const scale = e.size * Math.sin(Math.min(1, lifeT) * Math.PI);
        this.dummyObj.position.set(
          centerX + e.xOff + Math.sin(time * 2.2 + e.phase) * 0.55,
          lavaY + e.yOff,
          e.z
        );
        this.dummyObj.rotation.set(time * 2 + e.phase, time * 1.6, 0);
        this.dummyObj.scale.setScalar(Math.max(0.001, scale));
        this.dummyObj.updateMatrix();
        this.lavaEmberMesh.setMatrixAt(i, this.dummyObj.matrix);
      }
      this.lavaEmberMesh.instanceMatrix.needsUpdate = true;
    }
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
