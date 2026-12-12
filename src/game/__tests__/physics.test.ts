import { describe, expect, it } from 'vitest';
import { PHYSICS } from '../constants';
import {
  collectFuelBottles,
  computeAimPreview,
  computeRopeMaterial,
  computeRopeTTL,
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
  restLength: number,
  ttl = 20
): ThreadState {
  const mat = computeRopeMaterial(restLength);
  return {
    id,
    status: 'ATTACHED',
    anchor: { x: anchorX, y: anchorY },
    anchorNormal: { x: id === 'L' ? 1 : -1, y: 0 },
    tipPos: { x: anchorX, y: anchorY },
    restLength,
    targetRestLength: restLength,
    springK: mat.springK,
    springDamping: mat.springDamping,
    retractSpeed: mat.retractSpeed,
    thicknessScale: mat.thicknessScale,
    ttl,
    maxTtl: ttl,
    isAbrading: false,
    abradePoint: null,
    shootProgress: 1,
    willSnapInstantly: false,
    pendingTtl: ttl,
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

    // Strictly ascending Y prevents inverted ceiling normals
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

describe('Non-Linear Rope TTL & Elastic Physics', () => {
  it('computes non-linear TTL: generous up close, collapses steeply far away, cracks at limit', () => {
    const ttlNear = computeRopeTTL(3.0, 1.0);
    const ttlMid = computeRopeTTL(6.0, 1.0);
    const ttlFar = computeRopeTTL(9.5, 1.0);
    const ttlTooFar = computeRopeTTL(12.6, 1.0);

    expect(ttlNear).toBeGreaterThan(20);
    expect(ttlMid).toBeGreaterThan(7);
    expect(ttlMid).toBeLessThan(13);
    expect(ttlFar).toBeLessThan(2.0);
    expect(ttlFar).toBeGreaterThan(0);
    expect(ttlTooFar).toBe(0);
  });

  it('raycasts nearest usable rock surface and flags extreme distances as instant crack', () => {
    const gen = new WorldGenerator(123);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);

    const hitL = raycastRock(getSocketWorldPos(robot, 'L'), { x: -0.82, y: 0.57 }, 12, chunks);
    const hitR = raycastRock(getSocketWorldPos(robot, 'R'), { x: 0.82, y: 0.57 }, 12, chunks);
    expect(hitL).not.toBeNull();
    expect(hitR).not.toBeNull();

    const nearPreview = computeAimPreview(robot, 'L', { x: -5, y: 4 }, chunks, 1.0);
    expect(nearPreview.hasValidHit).toBe(true);
    expect(nearPreview.willSnapInstantly).toBe(false);
    expect(nearPreview.predictedTtl).toBeGreaterThan(5);

    // Ceiling 14m above exceeds ROPE_HARD_SNAP_DIST -> instant crack!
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
      segments: [{ ax: -5, ay: 14, bx: 5, by: 14, nx: 0, ny: -1, isSpikeEdge: false }],
    };
    const farPreview = computeAimPreview(robot, 'L', { x: 0, y: 14 }, [farChunk], 1.0);
    expect(farPreview.willSnapInstantly).toBe(true);
    expect(farPreview.predictedTtl).toBe(0);
  });

  it('hangs stably on both ropes and swings like a pendulum when one leg detaches', () => {
    const gen = new WorldGenerator(99);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -3.5, 2.5, 3.6, 20),
      R: makeThread('R', 3.5, 2.5, 3.6, 20),
    };

    for (let i = 0; i < 60; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT);
    }
    expect(Math.abs(robot.pos.x)).toBeLessThan(0.25);

    threads.L.status = 'DETACHED';
    let maxX = robot.pos.x;
    let maxSpeed = 0;
    for (let i = 0; i < 75; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT);
      maxX = Math.max(maxX, robot.pos.x);
      maxSpeed = Math.max(maxSpeed, Math.hypot(robot.vel.x, robot.vel.y));
    }
    expect(maxX).toBeGreaterThan(2.0);
    expect(maxSpeed).toBeGreaterThan(3.0);
  });

  it('drains rope TTL continuously and accelerates TTL loss sharply when touching rocks in middle', () => {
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

    // Clean rope (no obstacle) drains ~1.0s over 60 ticks
    const cleanBot = makeRobot(0, 0);
    const cleanThreads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1, 10), status: 'DETACHED' },
      R: makeThread('R', 0.52, 5.0, 4.9, 10),
    };
    for (let i = 0; i < 60; i++) {
      stepPhysics(cleanBot, cleanThreads, [], PHYSICS.FIXED_DT);
    }
    expect(cleanThreads.R.ttl).toBeCloseTo(9.0, 1);

    // Rope rubbing a rock in its middle loses TTL much faster and snaps sooner!
    const abradeBot = makeRobot(0, 0);
    const abradeThreads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1, 10), status: 'DETACHED' },
      R: makeThread('R', 0.52, 5.0, 4.9, 10),
    };
    let sawAbrading = false;
    let snappedReason: string | null = null;
    for (let i = 0; i < 300; i++) {
      const res = stepPhysics(abradeBot, abradeThreads, [obstacleChunk], PHYSICS.FIXED_DT);
      if (abradeThreads.R.isAbrading) sawAbrading = true;
      if (res.snaps.length > 0) {
        snappedReason = res.snaps[0].reason;
        break;
      }
    }
    expect(sawAbrading).toBe(true);
    expect(snappedReason).toBe('abrade');
    expect(abradeThreads.R.status).toBe('DETACHED');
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

    // 1-rope swing
    const bot1 = makeRobot(0, 0);
    const th1: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0, 3.5, 3.3, 20),
    };
    let maxX1 = 0;
    for (let i = 0; i < 40; i++) {
      stepPhysics(bot1, th1, chunks, PHYSICS.FIXED_DT, 1, 25);
      maxX1 = Math.max(maxX1, bot1.pos.x);
    }
    expect(maxX1).toBeGreaterThan(1.8);
    expect(bot1.fuel).toBeLessThan(PHYSICS.MAX_FUEL);

    // 2-rope sway
    const bot2 = makeRobot(0, 0.25);
    const th2: Record<LegId, ThreadState> = {
      L: makeThread('L', -3.5, 2.5, 3.5, 20),
      R: makeThread('R', 3.5, 2.5, 3.5, 20),
    };
    for (let i = 0; i < 30; i++) stepPhysics(bot2, th2, chunks, PHYSICS.FIXED_DT, 0);
    const baseX = bot2.pos.x;
    let maxDelta = 0;
    for (let i = 0; i < 45; i++) {
      stepPhysics(bot2, th2, chunks, PHYSICS.FIXED_DT, 1, 25);
      maxDelta = Math.max(maxDelta, bot2.pos.x - baseX);
    }
    expect(maxDelta).toBeGreaterThan(0.75);

    // Fuel bottle pickup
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
