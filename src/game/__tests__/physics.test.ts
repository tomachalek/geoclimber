import { describe, expect, it } from 'vitest';
import { DIFFICULTIES, PHYSICS } from '../constants';
import {
  collectBatteryCells,
  computeAimPreview,
  computeInitialStretchDamage,
  computeRopeMaterial,
  getSocketWorldPos,
  raycastRock,
  stepLava,
  stepPhysics,
} from '../physics';
import type { LegId, RobotState, ThreadState } from '../types';
import { WorldGenerator } from '../worldGen';

function makeRobot(x = 0, y = 0.25): RobotState {
  return {
    pos: { x, y },
    vel: { x: 0, y: 0 },
    angle: 0,
    omega: 0,
    radius: PHYSICS.ROBOT_RADIUS,
    halfW: PHYSICS.ROBOT_HALF_W,
    halfH: PHYSICS.ROBOT_HALF_H,
    hull: PHYSICS.MAX_HULL,
    maxHull: PHYSICS.MAX_HULL,
    battery: PHYSICS.MAX_BATTERY,
    maxBattery: PHYSICS.MAX_BATTERY,
    invulnTimer: 0,
    winceTimer: 0,
    blinkTimer: 2,
    blinkDuration: 0,
    eyeLook: { x: 0, y: 0 },
  };
}

function makeThread(
  id: LegId,
  anchorX: number,
  anchorY: number,
  naturalLength: number,
  restLength = naturalLength,
  health = 100
): ThreadState {
  const mat = computeRopeMaterial(naturalLength);
  return {
    id,
    status: 'ATTACHED',
    anchor: { x: anchorX, y: anchorY },
    anchorNormal: { x: id === 'L' ? 1 : -1, y: 0 },
    tipPos: { x: anchorX, y: anchorY },
    restLength,
    naturalLength,
    springK: mat.springK,
    springDamping: mat.springDamping,
    retractSpeed: mat.retractSpeed,
    thicknessScale: mat.thicknessScale,
    health,
    peakCycleStretch: 0,
    inStretchCycle: false,
    isAbrading: false,
    abradePoint: null,
    shootProgress: 1,
    willSnapInstantly: false,
    pendingNaturalLength: naturalLength,
    stretchRatio: 1,
    winchLoad: 0,
  };
}

describe('WorldGenerator', () => {
  it('generates continuous seams, curvy fissure, mountain relief, ascending Y, and fuel bottles', () => {
    const gen = new WorldGenerator(42, 2);
    const chunks = gen.ensureChunksForY(0, 90);
    expect(chunks.length).toBeGreaterThanOrEqual(5);

    for (let i = 0; i < chunks.length - 1; i++) {
      const a = chunks[i];
      const b = chunks[i + 1];
      const aLeftTop = a.leftPoints[a.leftPoints.length - 1];
      const bLeftBot = b.leftPoints[0];
      expect(Math.hypot(aLeftTop.x - bLeftBot.x, aLeftTop.y - bLeftBot.y)).toBeLessThan(0.01);

      const aRightTop = a.rightPoints[a.rightPoints.length - 1];
      const bRightBot = b.rightPoints[0];
      expect(Math.hypot(aRightTop.x - bRightBot.x, aRightTop.y - bRightBot.y)).toBeLessThan(0.01);
    }

    const allLeftX = chunks.flatMap((c) => c.leftPoints.map((p) => p.x));
    const allRightX = chunks.flatMap((c) => c.rightPoints.map((p) => p.x));
    expect(Math.max(...allLeftX) - Math.min(...allLeftX)).toBeGreaterThan(6.0);
    expect(Math.max(...allRightX) - Math.min(...allRightX)).toBeGreaterThan(6.0);
    expect(Math.max(...allLeftX)).toBeGreaterThan(Math.min(...allRightX));

    for (const c of chunks) {
      for (let i = 1; i < c.leftPoints.length; i++) {
        expect(c.leftPoints[i].y).toBeGreaterThan(c.leftPoints[i - 1].y);
      }
      for (let i = 1; i < c.rightPoints.length; i++) {
        expect(c.rightPoints[i].y).toBeGreaterThan(c.rightPoints[i - 1].y);
      }
    }

    const totalBatteries = chunks.reduce((acc, c) => acc + c.batteries.length, 0);
    expect(totalBatteries).toBeGreaterThanOrEqual(4);

    // Embedded fossils & dinosaur skeletons spawn across the geological strata
    const allFossils = chunks.flatMap((c) => c.fossils);
    expect(allFossils.length).toBeGreaterThanOrEqual(10);
    expect(allFossils.some((f) => f.kind === 'dino_skeleton' || f.kind === 'dino_skull')).toBe(true);
  });

  it('generates surface borehole opening with attachable scientific tent ceiling', () => {
    const gen = new WorldGenerator(42, 2, 70);
    const camp = gen.getSurfaceCamp();
    const chunks = gen.ensureChunksForY(54, 78);

    // Standing near the top of the borehole, aiming straight up at the tent ceiling hits cleanly!
    const hitCeiling = raycastRock(
      { x: camp.centerX, y: camp.y - 1.5 },
      { x: 0, y: 1 },
      12,
      chunks
    );
    expect(hitCeiling).not.toBeNull();
    expect(hitCeiling!.point.y).toBeGreaterThan(camp.y + 4.0);
    expect(hitCeiling!.point.y).toBeLessThanOrEqual(camp.tentPeakY + 0.1);
  });

  it('guarantees a sphere larger than the robot can continuously pass from 0m to surface across 50 random seeds', () => {
    const testRadius = PHYSICS.ROBOT_RADIUS * 1.35; // 35% safety margin beyond robot diameter!

    for (let seed = 1; seed <= 50; seed++) {
      const gen = new WorldGenerator(seed * 7919, 2, 95);
      const chunks = gen.ensureChunksForY(0, 100);
      const undergroundChunks = chunks.filter((c) => c.leftPoints.length > 1);
      expect(undergroundChunks.length).toBeGreaterThanOrEqual(5);

      for (let i = 0; i < undergroundChunks.length; i++) {
        const c = undergroundChunks[i];
        const prev = i > 0 ? undergroundChunks[i - 1] : undefined;
        const exitX = gen.runSpherePreflight(
          c.yStart,
          c.yEnd,
          c.leftPoints,
          c.rightPoints,
          c.islands,
          prev,
          testRadius
        );
        expect(exitX, `Seed ${seed}, chunk ${c.id} blocked!`).not.toBeNull();
      }
    }
  });
});

describe('Elastic Bungee Climbing & Stretch-Based Health', () => {
  it('computes proportional non-linear stretch damage (0 inside natural length, instant crack when over-stretched)', () => {
    const nat = 3.2;
    expect(computeInitialStretchDamage(2.5, nat, 1.85)).toBe(0);
    expect(computeInitialStretchDamage(3.2, nat, 1.85)).toBe(0);

    const mild = computeInitialStretchDamage(4.5, nat, 1.85);
    const heavy = computeInitialStretchDamage(7.2, nat, 1.85);
    const snap = computeInitialStretchDamage(9.5, nat, 1.85);

    expect(mild).toBeGreaterThan(3);
    expect(mild).toBeLessThan(20);
    expect(heavy).toBeGreaterThan(40);
    expect(heavy).toBeLessThan(80);
    expect(snap).toBe(100);
  });

  it('hoists the robot upward when an elastic rope stretches beyond its natural length and snaps back', () => {
    const robot = makeRobot(0, 0);
    const natLen = 2.6;
    // Shoot both ropes to anchors 5.6m above (well past 2.6m natural length!)
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -2.0, 5.4, natLen, 5.2, 65),
      R: makeThread('R', 2.0, 5.4, natLen, 5.2, 65),
    };

    for (let i = 0; i < 120; i++) {
      stepPhysics(robot, threads, [], PHYSICS.FIXED_DT);
    }

    // Bungee snapped back toward 2.6m natural length, hoisting the robot way upward!
    expect(robot.pos.y).toBeGreaterThan(2.0);
  });

  it('has ZERO time-based degradation when hanging calmly, but degrades under dynamic stretching or rock abrasion', () => {
    // 1. Calm hang at natural length -> zero health lost over 3 seconds!
    const calmBot = makeRobot(0, 0);
    const calmThreads: Record<LegId, ThreadState> = {
      L: makeThread('L', -2.4, 2.6, 3.2, 3.2, 100),
      R: makeThread('R', 2.4, 2.6, 3.2, 3.2, 100),
    };
    // Let initial gravity sag settle first
    for (let i = 0; i < 60; i++) {
      stepPhysics(calmBot, calmThreads, [], PHYSICS.FIXED_DT, false, 24, false);
    }
    const healthBeforeWait = calmThreads.L.health;
    for (let i = 0; i < 180; i++) {
      stepPhysics(calmBot, calmThreads, [], PHYSICS.FIXED_DT, false, 24, true);
    }
    expect(calmThreads.L.health).toBe(healthBeforeWait);

    // 2. Heavy drop/bounce stretching the rope dynamically wears health down!
    const dropBot = makeRobot(0, 1.5);
    dropBot.vel.y = -11.0;
    const dropThreads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0.5, 4.0, 2.6, 2.6, 100),
    };
    for (let i = 0; i < 90; i++) {
      stepPhysics(dropBot, dropThreads, [], PHYSICS.FIXED_DT, false, 24, true, 1.0, 1.85);
    }
    expect(dropThreads.R.health).toBeLessThan(97);

    // 3. Rubbing across a rock obstacle degrades health until snap!
    const obstacleChunk = {
      id: 0,
      yStart: -5,
      yEnd: 10,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      batteries: [],
      fossils: [],
      biomeIndex: 0,
      isSurfaceChunk: false,
      segments: [{ ax: -0.5, ay: 2.5, bx: 1.5, by: 2.5, nx: 0, ny: -1, isSpikeEdge: false }],
    };
    const abradeBot = makeRobot(0, 0);
    const abradeThreads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0.52, 5.0, 4.9, 4.9, 50),
    };
    let abradeSnapped = false;
    for (let i = 0; i < 240; i++) {
      const res = stepPhysics(abradeBot, abradeThreads, [obstacleChunk], PHYSICS.FIXED_DT);
      if (res.snaps.some((s) => s.reason === 'abrade')) {
        abradeSnapped = true;
        break;
      }
    }
    expect(abradeSnapped).toBe(true);
  });

  it('raycasts rock and predicts remaining stretch health or instant crack', () => {
    const gen = new WorldGenerator(123);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);

    const hitL = raycastRock(getSocketWorldPos(robot, 'L'), { x: -0.82, y: 0.57 }, 12, chunks);
    expect(hitL).not.toBeNull();

    const preview = computeAimPreview(robot, 'L', { x: -5, y: 4 }, chunks, 3.2, 1.85);
    expect(preview.hasValidHit).toBe(true);
    expect(preview.willSnapInstantly).toBe(false);
    expect(preview.predictedHealth).toBeGreaterThan(20);

    // Ceiling 12m above with a 2.5m rope -> > 4.5x stretch -> instant crack!
    const farChunk = {
      id: 0,
      yStart: 0,
      yEnd: 20,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      batteries: [],
      fossils: [],
      biomeIndex: 0,
      isSurfaceChunk: false,
      segments: [{ ax: -5, ay: 12, bx: 5, by: 12, nx: 0, ny: -1, isSpikeEdge: false }],
    };
    const farPreview = computeAimPreview(robot, 'L', { x: 0, y: 12 }, [farChunk], 2.5, 1.85);
    expect(farPreview.willSnapInstantly).toBe(true);
    expect(farPreview.predictedHealth).toBe(0);
  });

  it('deals speed-scaled hull damage on wall impacts (gentle bump = 0, fast slam = heavy)', () => {
    const wallChunk = {
      id: 0,
      yStart: -10,
      yEnd: 10,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      batteries: [],
      fossils: [],
      biomeIndex: 0,
      isSurfaceChunk: false,
      segments: [{ ax: 2.0, ay: -5, bx: 2.0, by: 5, nx: -1, ny: 0, isSpikeEdge: false }],
    };
    const detached: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: { ...makeThread('R', 0, 0, 1), status: 'DETACHED' },
    };

    const gentleBot = makeRobot(2.0 - PHYSICS.ROBOT_RADIUS - 0.05, 0);
    gentleBot.vel.x = 1.8;
    for (let i = 0; i < 6; i++) stepPhysics(gentleBot, detached, [wallChunk], PHYSICS.FIXED_DT);
    expect(gentleBot.hull).toBe(PHYSICS.MAX_HULL);

    const hardBot = makeRobot(2.0 - PHYSICS.ROBOT_RADIUS - 0.05, 0);
    hardBot.vel.x = 10.0;
    let totalDamage = 0;
    for (let i = 0; i < 6; i++) {
      const res = stepPhysics(hardBot, detached, [wallChunk], PHYSICS.FIXED_DT);
      for (const c of res.collisions) totalDamage += c.damage;
    }
    expect(totalDamage).toBeGreaterThan(20);
    expect(hardBot.hull).toBeLessThan(PHYSICS.MAX_HULL - 20);
  });

  it('electric winch hoists cleanly at sharp V-angle, stalls & drains battery/rope health near 180 deg, and recharges on battery pickup', () => {
    // 1. Sharp V-angle: ropes anchored high above (-1.6, 4.5) and (+1.6, 4.5)
    const vBot = makeRobot(0, 0);
    const vThreads: Record<LegId, ThreadState> = {
      L: makeThread('L', -1.6, 4.5, 4.4, 4.4, 100),
      R: makeThread('R', 1.6, 4.5, 4.4, 4.4, 100),
    };
    for (let i = 0; i < 40; i++) stepPhysics(vBot, vThreads, [], PHYSICS.FIXED_DT, false, 24, false);
    const vStartY = vBot.pos.y;
    for (let i = 0; i < 75; i++) {
      stepPhysics(vBot, vThreads, [], PHYSICS.FIXED_DT, true, 24, true, 1.0, 1.85);
    }
    const vLift = vBot.pos.y - vStartY;

    // 2. Near-180 deg opposing taut anchors: (-4.2, 0.2) and (+4.2, 0.2) already stretched nearly horizontal
    const flatBot = makeRobot(0, 0);
    const flatThreads: Record<LegId, ThreadState> = {
      L: makeThread('L', -4.2, 0.2, 2.2, 2.2, 100),
      R: makeThread('R', 4.2, 0.2, 2.2, 2.2, 100),
    };
    for (let i = 0; i < 40; i++) stepPhysics(flatBot, flatThreads, [], PHYSICS.FIXED_DT, false, 24, false);
    const flatStartY = flatBot.pos.y;
    for (let i = 0; i < 75; i++) {
      stepPhysics(flatBot, flatThreads, [], PHYSICS.FIXED_DT, true, 24, true, 1.0, 1.85);
    }
    const flatLift = flatBot.pos.y - flatStartY;

    // Sharp V-angle gives strong upward hoist; near-180 deg yields far less lift while draining battery & rope durability harder!
    expect(vLift).toBeGreaterThan(1.4);
    expect(vLift).toBeGreaterThan(flatLift + 1.0);
    expect(flatBot.battery).toBeLessThan(vBot.battery);
    expect(flatThreads.L.health).toBeLessThan(vThreads.L.health);

    // 3. Battery powerup pickup recharges winch battery
    const gen = new WorldGenerator(42, 2);
    const chunks = gen.ensureChunksForY(0, 36);
    const cell = chunks.flatMap((c) => c.batteries)[0];
    expect(cell).toBeDefined();
    vBot.battery = 10;
    vBot.pos.x = cell.x;
    vBot.pos.y = cell.y;
    const picked = collectBatteryCells(vBot, chunks);
    expect(picked.length).toBe(1);
    expect(vBot.battery).toBe(10 + PHYSICS.BATTERY_CELL_AMOUNT);
  });

  it('rises slowly with difficulty-scaled lava tempo, caps below surface tent, scorches robot, and melts submerged ropes', () => {
    // 1. Difficulty rise speeds strictly increase from Rookie -> Cadet -> Geologist -> Abyssal
    expect(DIFFICULTIES.rookie.lavaRiseSpeed).toBeLessThan(DIFFICULTIES.easy.lavaRiseSpeed);
    expect(DIFFICULTIES.easy.lavaRiseSpeed).toBeLessThan(DIFFICULTIES.normal.lavaRiseSpeed);
    expect(DIFFICULTIES.normal.lavaRiseSpeed).toBeLessThan(DIFFICULTIES.hard.lavaRiseSpeed);

    // Every difficulty gives reasonable time (> 150s) for lava to fill from start to surface
    for (const diff of Object.values(DIFFICULTIES)) {
      const fillDist = diff.targetHeight - PHYSICS.LAVA_START_Y;
      expect(fillDist / diff.lavaRiseSpeed).toBeGreaterThan(150);
    }

    // 2. Grace ramp + steady climb + cap below surface tent
    const bot = makeRobot(0, 10);
    const detached: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: { ...makeThread('R', 0, 0, 1), status: 'DETACHED' },
    };
    const earlyStep = stepLava(
      PHYSICS.LAVA_START_Y,
      bot,
      detached,
      1.0,
      0.5,
      DIFFICULTIES.normal.lavaRiseSpeed,
      95
    );
    const fullStep = stepLava(
      PHYSICS.LAVA_START_Y,
      bot,
      detached,
      1.0,
      10.0,
      DIFFICULTIES.normal.lavaRiseSpeed,
      95
    );
    expect(earlyStep.lavaY - PHYSICS.LAVA_START_Y).toBeLessThan(
      fullStep.lavaY - PHYSICS.LAVA_START_Y
    );
    expect(fullStep.lavaY - PHYSICS.LAVA_START_Y).toBeCloseTo(DIFFICULTIES.normal.lavaRiseSpeed, 2);

    // Stops cleanly below the surface borehole rim
    const capped = stepLava(94.5, makeRobot(0, 96), detached, 5.0, 200, 0.5, 95);
    expect(capped.lavaY).toBeCloseTo(95 - PHYSICS.LAVA_SURFACE_MARGIN, 4);

    // 3. Grazing & submerging scorches hull rapidly; submerged anchor melts rope
    const scorchBot = makeRobot(0, 5.0);
    const burnThreads: Record<LegId, ThreadState> = {
      L: makeThread('L', -2.5, 4.2, 3.0, 3.0, 30), // anchor below lavaY = 4.9
      R: makeThread('R', 2.5, 8.0, 3.0, 3.0, 100), // anchor safely above lava
    };
    let ropeMelted = false;
    let lavaY = 4.9;
    for (let i = 0; i < 60; i++) {
      const res = stepLava(lavaY, scorchBot, burnThreads, PHYSICS.FIXED_DT, 20, 0.48, 95);
      lavaY = res.lavaY;
      if (res.burnedSnaps.some((s) => s.reason === 'lava' && s.legId === 'L')) {
        ropeMelted = true;
      }
    }
    expect(scorchBot.hull).toBeLessThan(PHYSICS.MAX_HULL - 35);
    expect(ropeMelted).toBe(true);
    expect(burnThreads.R.health).toBe(100);
  });
});
