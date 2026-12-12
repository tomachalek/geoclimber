import { BIOMES, PHYSICS } from './constants';
import type {
  BatteryCell,
  FossilProp,
  RockChunk,
  RockSegment,
  SpikeTip,
  StrataLayer,
  SurfaceCampInfo,
  Vec2,
} from './types';

export function getStrataForY(y: number, surfaceY: number): StrataLayer {
  const frac = y / Math.max(1, surfaceY);
  if (frac < 0.3) return 'bedrock';
  if (frac < 0.62) return 'sediment';
  if (frac < 0.84) return 'gravel';
  return 'soil';
}

export function getStrataLabel(y: number, surfaceY: number): string {
  if (y >= surfaceY - 1.5) return 'Surface Research Tent';
  const layer = getStrataForY(y, surfaceY);
  if (layer === 'bedrock') return 'Deep Basalt Bedrock';
  if (layer === 'sediment') return 'Fossil Limestone';
  if (layer === 'gravel') return 'Gravel Conglomerate';
  return 'Rich Topsoil';
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SpineNode {
  y: number;
  x: number;
  halfGap: number;
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export class WorldGenerator {
  private seed: number;
  private chunks = new Map<number, RockChunk>();
  private lastLeftTop: Vec2 | null = null;
  private lastRightTop: Vec2 | null = null;
  /** Reachable exit X coordinate at the top of the last chunk for continuous sphere preflight */
  private lastPassableX = 0;

  /** Continuous procedural meandering spine waypoints for curving tectonic fissure */
  private spineNodes: SpineNode[] = [];
  private spineRng!: () => number;
  private nextSpineSide: -1 | 1 = 1;
  private macroCurveDir: -1 | 1 = 1;
  private macroCurveRemaining = 2;
  private macroCenterX = 0;
  private batteriesPerChunk = 2;
  private nextBatteryId = 1;
  private surfaceY = 95;
  private surfaceCamp: SurfaceCampInfo | null = null;

  constructor(seed = Date.now(), batteriesPerChunk = 2, surfaceY = 95) {
    this.seed = seed >>> 0;
    this.batteriesPerChunk = batteriesPerChunk;
    this.surfaceY = surfaceY;
    this.initSpine();
  }

  public reset(
    seed = Date.now(),
    batteriesPerChunk = this.batteriesPerChunk,
    surfaceY = this.surfaceY
  ): void {
    this.seed = seed >>> 0;
    this.batteriesPerChunk = batteriesPerChunk;
    this.surfaceY = surfaceY;
    this.chunks.clear();
    this.lastLeftTop = null;
    this.lastRightTop = null;
    this.lastPassableX = 0;
    this.nextBatteryId = 1;
    this.surfaceCamp = null;
    this.initSpine();
  }

  public getSurfaceY(): number {
    return this.surfaceY;
  }

  public getSurfaceCamp(): SurfaceCampInfo {
    if (!this.surfaceCamp) {
      const centerX = this.sampleSpine(this.surfaceY).x;
      this.surfaceCamp = {
        y: this.surfaceY,
        centerX,
        holeHalfWidth: 3.8,
        tentHalfWidth: 9.4,
        tentPeakY: this.surfaceY + 7.2,
        scientistX: centerX + 5.7,
      };
    }
    return this.surfaceCamp;
  }

  private initSpine(): void {
    this.spineRng = mulberry32(this.seed ^ 0x517cc1b7);
    this.nextSpineSide = this.spineRng() < 0.5 ? -1 : 1;
    this.macroCurveDir = this.spineRng() < 0.5 ? -1 : 1;
    this.macroCurveRemaining = 2 + Math.floor(this.spineRng() * 3);
    this.macroCenterX = 0;
    // Straight, welcoming starting chamber from y = -36 to y = 5
    this.spineNodes = [
      { y: -36, x: 0, halfGap: 5.5 },
      { y: -12, x: 0, halfGap: 5.5 },
      { y: 0, x: 0, halfGap: 5.6 },
      { y: 5.0, x: 0, halfGap: 5.2 },
    ];
  }

  private ensureSpineToY(targetY: number): void {
    let last = this.spineNodes[this.spineNodes.length - 1];
    while (last.y < targetY + 18) {
      const r = this.spineRng;
      // Vary vertical distance between major bends for organic mountain rhythm
      const dy = 4.8 + r() * 3.8;
      const nextY = last.y + dy;

      // Sweeping tectonic drift: fissure genuinely curves left or right for multi-segment turns!
      this.macroCurveRemaining--;
      if (this.macroCurveRemaining <= 0) {
        this.macroCurveDir = (this.macroCurveDir * -1) as -1 | 1;
        this.macroCurveRemaining = 2 + Math.floor(r() * 3);
      }
      // Gentle steering pull so fissure stays excitingly curvy without becoming flat horizontal
      const slopeStep = dy * (0.36 + r() * 0.34);
      this.macroCenterX += this.macroCurveDir * slopeStep;
      // Softly bias back if it has curved very far in one direction so curves sweep dramatically
      if (Math.abs(this.macroCenterX) > 15 && Math.sign(this.macroCenterX) === this.macroCurveDir) {
        this.macroCurveDir = (this.macroCurveDir * -1) as -1 | 1;
        this.macroCurveRemaining = 3 + Math.floor(r() * 2);
      }

      // Local alternating interlocking weave around the sweeping macro fissure center
      const altitude = Math.max(0, nextY);
      const localSwing = Math.min(2.6, 1.35 + altitude * 0.01) + r() * 1.1;
      if (r() < 0.16) {
        this.nextSpineSide = (this.nextSpineSide * -1) as -1 | 1;
      }
      const nextX = this.macroCenterX + this.nextSpineSide * localSwing;
      this.nextSpineSide = (this.nextSpineSide * -1) as -1 | 1;

      // Corridor width breathes between tight dramatic chutes and wider caverns
      const halfGap = 4.6 + r() * 1.9;
      last = { y: nextY, x: nextX, halfGap };
      this.spineNodes.push(last);
    }
  }

  public sampleSpine(y: number): { x: number; halfGap: number } {
    this.ensureSpineToY(y);
    const nodes = this.spineNodes;
    if (y <= nodes[0].y) return { x: nodes[0].x, halfGap: nodes[0].halfGap };

    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      if (y >= a.y && y <= b.y) {
        const u = (y - a.y) / Math.max(1e-4, b.y - a.y);
        // Smoothstep interpolation for natural meandering canyons
        const s = u * u * (3 - 2 * u);
        return {
          x: a.x + (b.x - a.x) * s,
          halfGap: a.halfGap + (b.halfGap - a.halfGap) * s,
        };
      }
    }
    const last = nodes[nodes.length - 1];
    return { x: last.x, halfGap: last.halfGap };
  }

  public ensureChunksForY(minY: number, maxY: number): RockChunk[] {
    const h = PHYSICS.CHUNK_HEIGHT;
    const startIdx = Math.floor(minY / h);
    const endIdx = Math.floor(maxY / h);

    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (!this.chunks.has(idx)) {
        const chunk = this.generateChunk(idx);
        this.chunks.set(idx, chunk);
      }
    }

    for (const [idx] of this.chunks) {
      if (idx < startIdx - 1) {
        this.chunks.delete(idx);
      }
    }

    const result: RockChunk[] = [];
    for (let idx = startIdx; idx <= endIdx; idx++) {
      const c = this.chunks.get(idx);
      if (c) result.push(c);
    }
    return result;
  }

  public getAllActiveChunks(): RockChunk[] {
    return Array.from(this.chunks.values()).sort((a, b) => a.id - b.id);
  }

  private generateChunk(chunkIdx: number): RockChunk {
    const h = PHYSICS.CHUNK_HEIGHT;
    const yStart = chunkIdx * h;
    const yEnd = yStart + h;
    const rng = mulberry32(this.seed ^ Math.imul(chunkIdx + 1013, 0x9e3779b1));

    // Above the surface -> open sunlit sky (no rock walls)
    if (yStart >= this.surfaceY) {
      return {
        id: chunkIdx,
        yStart,
        yEnd,
        leftPoints: [],
        rightPoints: [],
        islands: [],
        segments: [],
        spikeTips: [],
        batteries: [],
        fossils: [],
        biomeIndex: 0,
        isSurfaceChunk: false,
      };
    }

    const isSurfaceChunk = yStart < this.surfaceY && yEnd >= this.surfaceY;
    const effectiveTopY = isSurfaceChunk ? this.surfaceY : yEnd;

    this.ensureSpineToY(effectiveTopY + 10);

    const prevChunk = this.chunks.get(chunkIdx - 1);
    const leftPoints: Vec2[] = [];
    const rightPoints: Vec2[] = [];

    const s0 = this.sampleSpine(yStart);
    const startLeft: Vec2 = prevChunk && prevChunk.leftPoints.length > 0
      ? { ...prevChunk.leftPoints[prevChunk.leftPoints.length - 1] }
      : this.lastLeftTop && Math.abs(this.lastLeftTop.y - yStart) < 0.01
        ? { ...this.lastLeftTop }
        : { x: s0.x - s0.halfGap, y: yStart };

    const startRight: Vec2 = prevChunk && prevChunk.rightPoints.length > 0
      ? { ...prevChunk.rightPoints[prevChunk.rightPoints.length - 1] }
      : this.lastRightTop && Math.abs(this.lastRightTop.y - yStart) < 0.01
        ? { ...this.lastRightTop }
        : { x: s0.x + s0.halfGap, y: yStart };

    leftPoints.push(startLeft);
    rightPoints.push(startRight);

    // Build deeply indented, jagged mountain-chain silhouettes on both sides up to effectiveTopY
    this.buildMountainWall(leftPoints, -1, yStart, effectiveTopY, chunkIdx, isSurfaceChunk, rng);
    this.buildMountainWall(rightPoints, 1, yStart, effectiveTopY, chunkIdx, isSurfaceChunk, rng);

    // Enforce true 2D + dense horizontal-slice navigable clearance (including across chunk seam with prevChunk!)
    this.enforce2DClearance(leftPoints, rightPoints, 2.8, prevChunk);

    // On the surface chunk, cleanly flare the top borehole rim to match the scientific tent opening!
    if (isSurfaceChunk) {
      const camp = this.getSurfaceCamp();
      leftPoints[leftPoints.length - 1] = {
        x: camp.centerX - camp.holeHalfWidth,
        y: camp.y,
      };
      rightPoints[rightPoints.length - 1] = {
        x: camp.centerX + camp.holeHalfWidth,
        y: camp.y,
      };
      // Re-verify clearance right below the flared borehole rim
      this.enforce2DClearance(leftPoints, rightPoints, 2.8, prevChunk);
    }

    // Occasional jagged floating rock islands below the surface chamber
    let islands: Vec2[][] = [];
    if (chunkIdx >= 1 && !isSurfaceChunk && rng() < 0.55) {
      const island = this.tryBuildIsland(yStart, effectiveTopY, leftPoints, rightPoints, rng);
      if (island) islands.push(island);
    }

    // Preflight sphere-passability check: internally pass a sphere (robot radius + 42% safety margin!)
    // from bottom to top of this chunk; if anything pinches, automatically carve open & re-verify!
    const preflightRadius = PHYSICS.ROBOT_RADIUS * 1.42; // ~0.80m radius (1.60m diameter vs 1.12m robot)
    if (chunkIdx >= 0) {
      let exitX = this.runSpherePreflight(
        yStart,
        effectiveTopY,
        leftPoints,
        rightPoints,
        islands,
        prevChunk,
        preflightRadius
      );

      if (exitX === null && islands.length > 0) {
        // First try dropping any island that caused the choke
        islands = [];
        exitX = this.runSpherePreflight(
          yStart,
          effectiveTopY,
          leftPoints,
          rightPoints,
          islands,
          prevChunk,
          preflightRadius
        );
      }

      if (exitX === null) {
        // Guaranteed fallback carve along the meandering spine so the sphere ALWAYS fits cleanly!
        this.carveGuaranteedCorridor(leftPoints, rightPoints, isSurfaceChunk, preflightRadius + 0.55);
        this.enforce2DClearance(leftPoints, rightPoints, 2.8, prevChunk);
        exitX =
          this.runSpherePreflight(
            yStart,
            effectiveTopY,
            leftPoints,
            rightPoints,
            islands,
            prevChunk,
            preflightRadius
          ) ?? this.sampleSpine(effectiveTopY).x;
      }

      this.lastPassableX = exitX;
    }

    this.lastLeftTop = leftPoints[leftPoints.length - 1];
    this.lastRightTop = rightPoints[rightPoints.length - 1];

    const segments: RockSegment[] = [];
    const spikeTips: SpikeTip[] = [];

    this.extractWallGeometry(leftPoints, -1, segments, spikeTips);
    this.extractWallGeometry(rightPoints, 1, segments, spikeTips);

    for (const poly of islands) {
      this.extractIslandGeometry(poly, segments, spikeTips);
    }

    // Add attachable surface ground platforms & scientific research tent arched ceiling!
    if (isSurfaceChunk) {
      this.appendSurfaceTentSegments(segments);
    }

    const batteries =
      chunkIdx >= 0
        ? this.spawnBatteryCells(yStart, effectiveTopY, leftPoints, rightPoints, segments, rng)
        : [];

    const fossils = this.spawnFossils(yStart, effectiveTopY, leftPoints, rightPoints, rng);
    const biomeIndex = Math.max(0, Math.floor(Math.max(0, yStart) / 36)) % BIOMES.length;

    return {
      id: chunkIdx,
      yStart,
      yEnd: effectiveTopY,
      leftPoints,
      rightPoints,
      islands,
      segments,
      spikeTips,
      batteries,
      fossils,
      biomeIndex,
      isSurfaceChunk,
    };
  }

  /**
   * Builds real physics-attachable ground platforms and arched scientific tent ceiling ribs
   * so GEO-07 can shoot its final ropes onto the tent ceiling and pull itself out onto the surface!
   */
  private appendSurfaceTentSegments(segments: RockSegment[]): void {
    const camp = this.getSurfaceCamp();
    const { centerX, y, holeHalfWidth, tentHalfWidth, tentPeakY } = camp;

    // Flat ground platforms on left & right of borehole opening
    segments.push({
      ax: centerX - tentHalfWidth - 18,
      ay: y,
      bx: centerX - holeHalfWidth,
      by: y,
      nx: 0,
      ny: 1,
      isSpikeEdge: false,
    });
    segments.push({
      ax: centerX + holeHalfWidth,
      ay: y,
      bx: centerX + tentHalfWidth + 18,
      by: y,
      nx: 0,
      ny: 1,
      isSpikeEdge: false,
    });

    // Geodesic scientific tent arched roof panels (attachable overhead truss ceiling!)
    const archPts: Vec2[] = [];
    const steps = 10;
    const archHeight = tentPeakY - y;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = Math.PI * (1 - t); // PI (left base) -> 0 (right base)
      archPts.push({
        x: centerX + Math.cos(angle) * tentHalfWidth,
        y: y + Math.sin(angle) * archHeight,
      });
    }
    for (let i = 0; i < archPts.length - 1; i++) {
      const a = archPts[i];
      const b = archPts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      // Inward-downward normal pointing into the tent interior
      segments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        nx: dy / len,
        ny: -dx / len,
        isSpikeEdge: false,
      });
    }
  }

  /** Places embedded dinosaur skeletons, skulls, ammonites, gravel pebbles, and roots inside the solid rock walls */
  private spawnFossils(
    yStart: number,
    yEnd: number,
    leftPts: Vec2[],
    rightPts: Vec2[],
    rng: () => number
  ): FossilProp[] {
    const fossils: FossilProp[] = [];
    if (yEnd - yStart < 4 || leftPts.length < 2 || rightPts.length < 2) return fossils;

    const count = Math.max(2, Math.round((yEnd - yStart) / 4.2));
    const stepY = (yEnd - yStart - 2.2) / count;

    for (let i = 0; i < count; i++) {
      const y = yStart + 1.1 + i * stepY + rng() * Math.max(0.5, stepY * 0.65);
      if (y > this.surfaceY - 1.1) continue;

      const side: -1 | 1 = (i % 2 === 0 ? -1 : 1) * (rng() < 0.25 ? -1 : 1) as -1 | 1;
      const wallX = side === -1 ? this.sampleWallXAtY(leftPts, y) : this.sampleWallXAtY(rightPts, y);
      // Embed safely inside the solid rock mass (2.1..4.8 units behind the cliff edge!)
      const depthIntoWall = 2.15 + rng() * 2.7;
      const x = wallX + side * depthIntoWall;

      const layer = getStrataForY(y, this.surfaceY);
      let kind: FossilProp['kind'];
      const r = rng();

      if (layer === 'bedrock') {
        kind = r < 0.62 ? 'crystal_vein' : r < 0.85 ? 'ammonite' : 'dino_skull';
      } else if (layer === 'sediment') {
        kind = r < 0.42 ? 'dino_skeleton' : r < 0.72 ? 'dino_skull' : 'ammonite';
      } else if (layer === 'gravel') {
        kind = r < 0.58 ? 'pebble_cluster' : r < 0.8 ? 'ammonite' : 'dino_skull';
      } else {
        kind = r < 0.62 ? 'root_cluster' : 'pebble_cluster';
      }

      fossils.push({
        kind,
        x,
        y,
        scale: 0.85 + rng() * 0.48,
        rotation: (rng() - 0.5) * 0.55,
        flipX: side === 1,
      });
    }

    return fossils;
  }

  private spawnBatteryCells(
    yStart: number,
    yEnd: number,
    leftPts: Vec2[],
    rightPts: Vec2[],
    segments: RockSegment[],
    rng: () => number
  ): BatteryCell[] {
    const batteries: BatteryCell[] = [];
    const count = this.batteriesPerChunk;
    const minY = Math.max(yStart + 2.2, 6.0);
    const maxY = yEnd - 2.0;
    if (maxY <= minY || count <= 0) return batteries;

    const bandH = (maxY - minY) / count;
    const minRockClearSq = 1.25 * 1.25;

    for (let i = 0; i < count; i++) {
      const bandLow = minY + i * bandH;
      const bandHigh = bandLow + bandH;

      for (let attempt = 0; attempt < 10; attempt++) {
        const y = bandLow + (0.2 + rng() * 0.6) * (bandHigh - bandLow);
        const lx = this.sampleWallXAtY(leftPts, y);
        const rx = this.sampleWallXAtY(rightPts, y);
        const span = rx - lx;
        if (span < 3.0) continue;

        const frac = 0.24 + rng() * 0.52;
        const x = lx + span * frac;

        let clear = true;
        for (const seg of segments) {
          const dSq = pointToSegmentDistSq(x, y, seg.ax, seg.ay, seg.bx, seg.by);
          if (dSq < minRockClearSq) {
            clear = false;
            break;
          }
        }
        if (clear) {
          batteries.push({
            id: this.nextBatteryId++,
            x,
            y,
            radius: PHYSICS.BATTERY_CELL_RADIUS,
            amount: PHYSICS.BATTERY_CELL_AMOUNT,
            collected: false,
            phase: rng() * Math.PI * 2,
          });
          break;
        }
      }
    }

    return batteries;
  }

  private buildMountainWall(
    pts: Vec2[],
    side: -1 | 1,
    yStart: number,
    yEnd: number,
    chunkIdx: number,
    isSurfaceChunk: boolean,
    rng: () => number
  ): void {
    let y = yStart + 0.65 + rng() * 0.55;

    // Friendly starting ledges in lower part of chunk 0 so spawn always hangs symmetrically
    if (chunkIdx === 0) {
      const startLedges =
        side === -1
          ? [
              { x: -5.4, y: 1.2 },
              { x: -3.55, y: 2.5 }, // Starting left anchor outcrop
              { x: -3.85, y: 3.45 },
              { x: -6.1, y: 4.8 }, // Deep canyon indentation right above start
            ]
          : [
              { x: 5.4, y: 1.25 },
              { x: 3.55, y: 2.5 }, // Starting right anchor outcrop
              { x: 3.85, y: 3.45 },
              { x: 6.0, y: 4.9 }, // Deep canyon indentation right above start
            ];

      for (const p of startLedges) {
        pts.push(p);
      }
      y = 5.6 + rng() * 0.6;
    }

    const difficulty = Math.min(1, Math.max(0, yStart / 110));

    // Keep the top of chunk -1 (right below spawn) open, and flare gently into the borehole on the surface chunk
    const effectiveYEnd =
      chunkIdx === -1 ? yEnd - 3.6 : isSurfaceChunk ? yEnd - 2.6 : yEnd - 1.25;

    // Generate organic mountain-chain ridges, deep recessed bays, and staggered jutting spurs
    while (y < effectiveYEnd) {
      const spine = this.sampleSpine(y);
      // How strongly does the spine bend AWAY from this wall?
      // When spine bends away (e.g. spine.x > 0 for left wall), this wall has huge room to shoot a dramatic peak far across!
      const awayBias = -side * spine.x; // Positive when corridor bends away from this wall

      const roll = rng();

      if (roll < 0.36) {
        // 1. Dramatic towering mountain spur (multi-faceted ridge with a sharp jutting apex!)
        const remaining = effectiveYEnd - y;
        const span = Math.min(remaining, 1.9 + rng() * 2.1);
        if (span < 0.9) break;
        const yShoulder1 = y + span * (0.22 + rng() * 0.12);
        const yPeak = y + span * (0.46 + rng() * 0.16);
        const yShoulder2 = y + span * (0.72 + rng() * 0.12);
        const yValley = y + span;

        // Deeply indented canyon floor before the peak
        const coveDepth = 0.8 + rng() * 2.9;
        const baseX = this.sampleSpine(y).x + side * (this.sampleSpine(y).halfGap + coveDepth);
        pts.push({ x: baseX, y });

        // Craggy sub-tooth on ascending ridge
        const peakSpine = this.sampleSpine(yPeak);
        // Can jut close to the spine (even crossing x = 0 when spine curves away!)
        const clearanceFromSpine = 1.45 + rng() * (1.25 - difficulty * 0.25);
        const peakX = peakSpine.x + side * clearanceFromSpine;

        if (yShoulder1 < yPeak - 0.32 && rng() < 0.72) {
          const shFrac = 0.35 + rng() * 0.32;
          const shX = baseX + (peakX - baseX) * shFrac + side * (rng() - 0.5) * 0.5;
          pts.push({ x: shX, y: yShoulder1 });
          // Occasional notched cleft on the ridge face for genuine mountain-chain jaggedness
          if (rng() < 0.45 && yPeak - yShoulder1 > 0.65) {
            pts.push({
              x: shX + side * (0.55 + rng() * 0.7),
              y: (yShoulder1 + yPeak) * 0.5,
            });
          }
        }

        // Sharp main summit peak (can overhang upward or downward slightly!)
        pts.push({ x: peakX, y: yPeak });

        // Descending jagged slope into next deep fjord/indentation
        const coveAfter = 1.0 + rng() * 3.1;
        const valleySpine = this.sampleSpine(yValley);
        const valleyX = valleySpine.x + side * (valleySpine.halfGap + coveAfter);

        if (yShoulder2 < yValley - 0.32 && rng() < 0.65) {
          const sh2Frac = 0.38 + rng() * 0.28;
          pts.push({
            x: peakX + (valleyX - peakX) * sh2Frac,
            y: yShoulder2,
          });
        }

        pts.push({ x: valleyX, y: yValley });
        y = yValley + 0.45 + rng() * 0.9;
      } else if (roll < 0.66) {
        // 2. Jagged twin-peak / serrated mountain massif with deep internal cleft
        const remaining = effectiveYEnd - y;
        const totalSpan = Math.min(remaining, 2.4 + rng() * 2.2);
        if (totalSpan < 1.2) break;
        const y1 = y;
        const y2 = y + totalSpan * 0.28;
        const yCleft = y + totalSpan * 0.52;
        const y3 = y + totalSpan * 0.76;
        const y4 = y + totalSpan;

        const s1 = this.sampleSpine(y1);
        const s2 = this.sampleSpine(y2);
        const sC = this.sampleSpine(yCleft);
        const s3 = this.sampleSpine(y3);
        const s4 = this.sampleSpine(y4);

        pts.push({ x: s1.x + side * (s1.halfGap + 0.7 + rng() * 2.3), y: y1 });
        // Peak 1
        pts.push({ x: s2.x + side * (1.6 + rng() * 1.4), y: y2 });
        // Deep dramatic V-notch indentation between peaks
        pts.push({ x: sC.x + side * (sC.halfGap + 0.2 + rng() * 2.0), y: yCleft });
        // Peak 2 (often stronger when awayBias > 0)
        const bonusReach = awayBias > 0.5 ? 0.25 : 0;
        pts.push({ x: s3.x + side * Math.max(1.45, 1.55 - bonusReach + rng() * 1.35), y: y3 });
        // Deep bay out
        pts.push({ x: s4.x + side * (s4.halfGap + 1.0 + rng() * 2.5), y: y4 });

        y = y4 + 0.5 + rng() * 0.95;
      } else if (roll < 0.86) {
        // 3. Sharp needle-like overhanging sediment fang jutting out of a deep recess
        const remaining = effectiveYEnd - y;
        const fangWidth = Math.min(remaining, 1.1 + rng() * 1.1);
        if (fangWidth < 0.65) break;
        const yBaseA = y;
        const overhangTilt = (rng() - 0.5) * fangWidth * 0.55;
        const yTip = Math.max(
          yBaseA + 0.22,
          Math.min(yBaseA + fangWidth - 0.22, yBaseA + fangWidth * 0.5 + overhangTilt)
        );
        const yBaseB = yBaseA + fangWidth;

        const sA = this.sampleSpine(yBaseA);
        const sT = this.sampleSpine(yTip);
        const sB = this.sampleSpine(yBaseB);

        pts.push({ x: sA.x + side * (sA.halfGap + 1.2 + rng() * 2.8), y: yBaseA });
        pts.push({ x: sT.x + side * (1.5 + rng() * 1.15), y: yTip });
        pts.push({ x: sB.x + side * (sB.halfGap + 1.1 + rng() * 2.8), y: yBaseB });

        y = yBaseB + 0.55 + rng() * 1.0;
      } else {
        // 4. Deep carved cavern cove / wide alcove (gives breathing room and deep rock wall hooks)
        const remaining = effectiveYEnd - y;
        const coveSpan = Math.min(remaining, 1.8 + rng() * 1.8);
        if (coveSpan < 0.8) break;
        const yDeep = y + coveSpan * 0.5;
        const yExit = y + coveSpan;
        const sD = this.sampleSpine(yDeep);
        const sE = this.sampleSpine(yExit);

        pts.push({ x: sD.x + side * (sD.halfGap + 2.2 + rng() * 2.5), y: yDeep });
        pts.push({ x: sE.x + side * (sE.halfGap + 0.4 + rng() * 1.4), y: yExit });

        y = yExit + 0.45 + rng() * 0.75;
      }
    }

    // Seam point cleanly connected to spine envelope at yEnd
    const sEnd = this.sampleSpine(yEnd);
    pts.push({
      x: sEnd.x + side * (sEnd.halfGap + 0.5 + rng() * 1.6),
      y: yEnd,
    });

    // Guarantee strictly ascending Y across the entire wall polyline so no folded/inverted ceiling normals can ever occur
    for (let i = 1; i < pts.length - 1; i++) {
      const minAllowed = pts[i - 1].y + 0.08;
      const maxAllowed = yEnd - 0.08 * (pts.length - 1 - i);
      if (pts[i].y < minAllowed) pts[i].y = Math.min(maxAllowed, minAllowed);
      if (pts[i].y > maxAllowed) pts[i].y = maxAllowed;
    }
  }

  /**
   * True 2D Euclidean + dense horizontal-slice clearance enforcement:
   * Allows staggered mountain peaks to overlap on the X-axis at different Y elevations,
   * while guaranteeing every horizontal slice AND every 2D diagonal passage (including chunk seams)
   * stays comfortably wider than the robot!
   */
  private enforce2DClearance(
    leftPts: Vec2[],
    rightPts: Vec2[],
    minPassage: number,
    prevChunk?: RockChunk
  ): void {
    const minDistSq = minPassage * minPassage;

    // Include top ~4m of previous chunk's wall vertices so chunk seams never pinch!
    const prevLeftTail =
      prevChunk && prevChunk.leftPoints.length > 1
        ? prevChunk.leftPoints.filter((p) => p.y >= leftPts[0].y - 4.0)
        : [];
    const prevRightTail =
      prevChunk && prevChunk.rightPoints.length > 1
        ? prevChunk.rightPoints.filter((p) => p.y >= rightPts[0].y - 4.0)
        : [];

    const combinedLeft = [...prevLeftTail.slice(0, -1), ...leftPts];
    const combinedRight = [...prevRightTail.slice(0, -1), ...rightPts];

    const pushWallBack = (wall: Vec2[], opposite: Vec2[], side: -1 | 1) => {
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < wall.length - 1; i++) {
          const p = wall[i];
          let closestDistSq = Infinity;

          for (let j = 0; j < opposite.length - 1; j++) {
            const a = opposite[j];
            const b = opposite[j + 1];
            const segMinY = Math.min(a.y, b.y);
            const segMaxY = Math.max(a.y, b.y);
            if (p.y < segMinY - minPassage || p.y > segMaxY + minPassage) continue;

            const dSq = pointToSegmentDistSq(p.x, p.y, a.x, a.y, b.x, b.y);
            if (dSq < closestDistSq) {
              closestDistSq = dSq;
            }
          }

          // Guarantee horizontal gap at p.y
          const oppXAtY = this.sampleWallXAtY(opposite, p.y);
          const sameYGap = side === -1 ? oppXAtY - p.x : p.x - oppXAtY;
          if (sameYGap < minPassage) {
            const needed = minPassage - sameYGap + 0.1;
            p.x += side * needed;
            continue;
          }

          if (closestDistSq < minDistSq) {
            const deficit = minPassage - Math.sqrt(closestDistSq);
            p.x += side * (deficit + 0.18);
          }
        }
      }
    };

    pushWallBack(leftPts, combinedRight, -1);
    pushWallBack(rightPts, combinedLeft, 1);

    // Dense horizontal-slice pass: catch any mid-segment diagonal pinch between vertices!
    const yMin = leftPts[0].y;
    const yMax = leftPts[leftPts.length - 1].y;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = yMin + 0.25; y < yMax - 0.1; y += 0.25) {
        const lIdx = this.findSegmentIndexAtY(leftPts, y);
        const rIdx = this.findSegmentIndexAtY(rightPts, y);
        const lx = this.sampleWallXAtY(leftPts, y);
        const rx = this.sampleWallXAtY(rightPts, y);
        const gap = rx - lx;
        if (gap < minPassage) {
          const pushEach = (minPassage - gap) * 0.55 + 0.08;
          // Push interior endpoints of both straddling segments outward
          if (lIdx > 0 && lIdx < leftPts.length - 1) leftPts[lIdx].x -= pushEach;
          if (lIdx + 1 > 0 && lIdx + 1 < leftPts.length - 1) leftPts[lIdx + 1].x -= pushEach;
          if (rIdx > 0 && rIdx < rightPts.length - 1) rightPts[rIdx].x += pushEach;
          if (rIdx + 1 > 0 && rIdx + 1 < rightPts.length - 1) rightPts[rIdx + 1].x += pushEach;
        }
      }
    }
  }

  private findSegmentIndexAtY(pts: Vec2[], y: number): number {
    for (let i = 0; i < pts.length - 1; i++) {
      if (y >= pts[i].y && y <= pts[i + 1].y) return i;
    }
    return Math.max(0, pts.length - 2);
  }

  /**
   * Emergency corridor carve along the meandering spine if a sphere preflight detects any blockage.
   */
  private carveGuaranteedCorridor(
    leftPts: Vec2[],
    rightPts: Vec2[],
    keepTopEndpoints: boolean,
    minHalfWidth: number
  ): void {
    const endL = keepTopEndpoints ? leftPts.length - 1 : leftPts.length;
    for (let i = 1; i < endL; i++) {
      const s = this.sampleSpine(leftPts[i].y);
      if (leftPts[i].x > s.x - minHalfWidth) {
        leftPts[i].x = s.x - minHalfWidth;
      }
    }
    const endR = keepTopEndpoints ? rightPts.length - 1 : rightPts.length;
    for (let i = 1; i < endR; i++) {
      const s = this.sampleSpine(rightPts[i].y);
      if (rightPts[i].x < s.x + minHalfWidth) {
        rightPts[i].x = s.x + minHalfWidth;
      }
    }
  }

  /**
   * Preflight passability verifier: floods a 2D circle/sphere of radius `sphereRadius`
   * from the bottom of the chunk (yStart) to the top (yEnd), checking exact distance against
   * left wall, right wall, islands, and the top margin of the previous chunk.
   * Returns a reachable exit X at yEnd if passable, or null if blocked!
   */
  public runSpherePreflight(
    yStart: number,
    yEnd: number,
    leftPts: Vec2[],
    rightPts: Vec2[],
    islands: Vec2[][],
    prevChunk: RockChunk | undefined,
    sphereRadius: number
  ): number | null {
    const step = 0.36;
    const rows = Math.max(2, Math.ceil((yEnd - yStart) / step) + 1);
    const rSq = sphereRadius * sphereRadius;

    // Gather all obstacle segments relevant to this chunk (including seam overlap from prevChunk)
    const segs: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
    for (let i = 0; i < leftPts.length - 1; i++) {
      segs.push({ ax: leftPts[i].x, ay: leftPts[i].y, bx: leftPts[i + 1].x, by: leftPts[i + 1].y });
    }
    for (let i = 0; i < rightPts.length - 1; i++) {
      segs.push({
        ax: rightPts[i].x,
        ay: rightPts[i].y,
        bx: rightPts[i + 1].x,
        by: rightPts[i + 1].y,
      });
    }
    for (const poly of islands) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
      }
    }
    if (prevChunk) {
      for (const s of prevChunk.segments) {
        if (Math.max(s.ay, s.by) >= yStart - sphereRadius * 2) {
          segs.push({ ax: s.ax, ay: s.ay, bx: s.bx, by: s.by });
        }
      }
    }

    // Determine horizontal grid bounds
    let minX = Infinity;
    let maxX = -Infinity;
    for (const p of leftPts) {
      if (p.x < minX) minX = p.x;
    }
    for (const p of rightPts) {
      if (p.x > maxX) maxX = p.x;
    }
    const cols = Math.max(4, Math.ceil((maxX - minX) / step) + 1);

    // Precompute walkable grid: cell (r, c) is free if strictly inside walls and >= sphereRadius from all segments
    const free = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const y = Math.min(yEnd, yStart + r * step);
      const lx = this.sampleWallXAtY(leftPts, y);
      const rx = this.sampleWallXAtY(rightPts, y);
      if (rx - lx < sphereRadius * 2) continue;

      for (let c = 0; c < cols; c++) {
        const x = minX + c * step;
        if (x < lx + sphereRadius || x > rx - sphereRadius) continue;

        let blocked = false;
        for (let k = 0; k < segs.length; k++) {
          const s = segs[k];
          if (y < Math.min(s.ay, s.by) - sphereRadius || y > Math.max(s.ay, s.by) + sphereRadius) {
            continue;
          }
          if (pointToSegmentDistSq(x, y, s.ax, s.ay, s.bx, s.by) < rSq) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          free[r * cols + c] = 1;
        }
      }
    }

    // BFS from bottom row (row 0) — seed near lastPassableX if free, else all free bottom cells
    const visited = new Uint8Array(rows * cols);
    const queue: number[] = [];

    const preferredCol = Math.max(0, Math.min(cols - 1, Math.round((this.lastPassableX - minX) / step)));
    if (free[preferredCol]) {
      visited[preferredCol] = 1;
      queue.push(preferredCol);
    } else {
      for (let c = 0; c < cols; c++) {
        if (free[c]) {
          visited[c] = 1;
          queue.push(c);
        }
      }
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
    ];

    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const r = Math.floor(idx / cols);
      const c = idx - r * cols;

      if (r === rows - 1) {
        return minX + c * step;
      }

      for (let d = 0; d < dirs.length; d++) {
        const nr = r + dirs[d][1];
        const nc = c + dirs[d][0];
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const nIdx = nr * cols + nc;
        if (free[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }

    return null;
  }

  private sampleWallXAtY(pts: Vec2[], y: number): number {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if ((y >= a.y && y <= b.y) || (y <= a.y && y >= b.y)) {
        const denom = b.y - a.y;
        const t = Math.abs(denom) < 1e-5 ? 0 : (y - a.y) / denom;
        return a.x + (b.x - a.x) * t;
      }
    }
    return pts[pts.length - 1].x;
  }

  private tryBuildIsland(
    yStart: number,
    yEnd: number,
    leftPts: Vec2[],
    rightPts: Vec2[],
    rng: () => number
  ): Vec2[] | null {
    const cy = yStart + 4.5 + rng() * (yEnd - yStart - 9);

    let maxLeft = -Infinity;
    let minRight = Infinity;
    for (let dy = -2.4; dy <= 2.4; dy += 0.6) {
      maxLeft = Math.max(maxLeft, this.sampleWallXAtY(leftPts, cy + dy));
      minRight = Math.min(minRight, this.sampleWallXAtY(rightPts, cy + dy));
    }

    const span = minRight - maxLeft;
    if (span < 6.8) return null;

    const cx = (maxLeft + minRight) * 0.5 + (rng() - 0.5) * 0.9;
    const rx = 0.85 + rng() * 0.5;
    const ry = 1.05 + rng() * 0.6;
    const count = 6 + (rng() < 0.45 ? 2 : 0);
    const poly: Vec2[] = [];

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + rng() * 0.28;
      const spikiness = i % 2 === 0 ? 1.28 : 0.68;
      poly.push({
        x: cx + Math.cos(angle) * rx * spikiness,
        y: cy + Math.sin(angle) * ry * spikiness,
      });
    }

    return poly;
  }

  private extractWallGeometry(
    pts: Vec2[],
    side: -1 | 1,
    segments: RockSegment[],
    spikeTips: SpikeTip[]
  ): void {
    const spikeVertexIndices = new Set<number>();

    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];

      // Safe spawn zone
      if (curr.y < 5.2) continue;

      // Must protrude inward toward the open shaft relative to neighbors
      const midX = (prev.x + next.x) * 0.5;
      const inwardDelta = side === -1 ? curr.x - midX : midX - curr.x;
      if (inwardDelta < 0.48) continue;

      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < 0.25 || len2 < 0.25) continue;

      const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
      const interiorAngle = Math.acos(Math.max(-1, Math.min(1, dot)));

      // Sharp acute protruding mountain tips become hazardous crystal tips
      if (interiorAngle < 1.48) {
        const bx = -(v1x / len1 + v2x / len2);
        const by = -(v1y / len1 + v2y / len2);
        const blen = Math.hypot(bx, by) || 1;
        spikeVertexIndices.add(i);
        spikeTips.push({
          x: curr.x,
          y: curr.y,
          dirX: bx / blen,
          dirY: by / blen,
          sharpness: Math.min(1, (1.52 - interiorAngle) / 1.0),
          radius: 0.3,
        });
      }
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;

      const nx = side === -1 ? dy / len : -dy / len;
      const ny = side === -1 ? -dx / len : dx / len;

      segments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        nx,
        ny,
        isSpikeEdge: spikeVertexIndices.has(i) || spikeVertexIndices.has(i + 1),
      });
    }
  }

  private extractIslandGeometry(
    poly: Vec2[],
    segments: RockSegment[],
    spikeTips: SpikeTip[]
  ): void {
    const n = poly.length;
    const spikeIndices = new Set<number>();

    for (let i = 0; i < n; i++) {
      const prev = poly[(i - 1 + n) % n];
      const curr = poly[i];
      const next = poly[(i + 1) % n];

      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < 0.2 || len2 < 0.2) continue;

      const cross = v2x * v1y - v2y * v1x;
      if (cross <= 0) continue;

      const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (angle < 1.45) {
        const bx = -(v1x / len1 + v2x / len2);
        const by = -(v1y / len1 + v2y / len2);
        const blen = Math.hypot(bx, by) || 1;
        spikeIndices.add(i);
        spikeTips.push({
          x: curr.x,
          y: curr.y,
          dirX: bx / blen,
          dirY: by / blen,
          sharpness: Math.min(1, (1.5 - angle) / 0.9),
          radius: 0.28,
        });
      }
    }

    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;

      segments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        nx: dy / len,
        ny: -dx / len,
        isSpikeEdge: spikeIndices.has(i) || spikeIndices.has((i + 1) % n),
      });
    }
  }
}
