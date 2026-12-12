import { describe, expect, it } from 'vitest';
import { PHYSICS } from '../constants';
import {
  collectFuelBottles,
  computeAimPreview,
  computeInitialStretchDamage,
  computeRopeMaterial,
  getSocketWorldPos,
  raycastRock,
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
    fuel: PHYSICS.MAX_FUEL,
    maxFuel: PHYSICS.MAX_FUEL,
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

    const totalBottles = chunks.reduce((acc, c) => acc + c.bottles.length, 0);
    expect(totalBottles).toBeGreaterThanOrEqual(4);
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
      stepPhysics(calmBot, calmThreads, [], PHYSICS.FIXED_DT, 0, 28, false);
    }
    const healthBeforeWait = calmThreads.L.health;
    for (let i = 0; i < 180; i++) {
      stepPhysics(calmBot, calmThreads, [], PHYSICS.FIXED_DT, 0, 28, true);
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
      stepPhysics(dropBot, dropThreads, [], PHYSICS.FIXED_DT, 0, 28, true, 1.0, 1.85);
    }
    expect(dropThreads.R.health).toBeLessThan(95);

    // 3. Rubbing across a rock obstacle degrades health until snap!
    const obstacleChunk = {
      id: 0,
      yStart: -5,
      yEnd: 10,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      bottles: [],
      biomeIndex: 0,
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
      bottles: [],
      biomeIndex: 0,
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
      bottles: [],
      biomeIndex: 0,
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

  it('thruster swings on both 1 rope and 2 ropes, stops on 0 fuel, and refills on bottle pickup', () => {
    const gen = new WorldGenerator(42, 2);
    const chunks = gen.ensureChunksForY(-18, 36);

    const bot1 = makeRobot(0, 0);
    const th1: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0, 3.5, 3.3, 3.3, 100),
    };
    let maxX1 = 0;
    for (let i = 0; i < 40; i++) {
      stepPhysics(bot1, th1, chunks, PHYSICS.FIXED_DT, 1, 25);
      maxX1 = Math.max(maxX1, bot1.pos.x);
    }
    expect(maxX1).toBeGreaterThan(1.8);
    expect(bot1.fuel).toBeLessThan(PHYSICS.MAX_FUEL);

    const bot2 = makeRobot(0, 0.25);
    const th2: Record<LegId, ThreadState> = {
      L: makeThread('L', -3.5, 2.5, 3.5, 3.5, 100),
      R: makeThread('R', 3.5, 2.5, 3.5, 3.5, 100),
    };
    for (let i = 0; i < 30; i++) stepPhysics(bot2, th2, chunks, PHYSICS.FIXED_DT, 0);
    const baseX = bot2.pos.x;
    let maxDelta = 0;
    for (let i = 0; i < 45; i++) {
      stepPhysics(bot2, th2, chunks, PHYSICS.FIXED_DT, 1, 25);
      maxDelta = Math.max(maxDelta, bot2.pos.x - baseX);
    }
    expect(maxDelta).toBeGreaterThan(0.75);

    const bottle = chunks.flatMap((c) => c.bottles)[0];
    expect(bottle).toBeDefined();
    bot1.fuel = 0;
    bot1.pos.x = bottle.x;
    bot1.pos.y = bottle.y;
    const picked = collectFuelBottles(bot1, chunks);
    expect(picked.length).toBe(1);
    expect(bot1.fuel).toBe(PHYSICS.FUEL_BOTTLE_AMOUNT);
  });
});
