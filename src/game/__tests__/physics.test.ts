import { describe, expect, it } from 'vitest';
import { PHYSICS } from '../constants';
import {
  ARROW_FLIGHT_SPEED,
  ARROW_MAX_FLIGHT_DIST,
  buildRopeOption,
  collectFuelBottles,
  computeAimPreview,
  getHangingRopeTail,
  getSocketWorldPos,
  raycastRock,
  stepArrowsAndHangingRopes,
  stepPhysics,
} from '../physics';
import type { FlyingRopeArrow, HangingRope, LegId, RobotState, ThreadState } from '../types';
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
  spoolLen = 5.2
): ThreadState {
  const opt = buildRopeOption(0, spoolLen);
  return {
    id,
    status: 'ATTACHED',
    anchor: { x: anchorX, y: anchorY },
    anchorNormal: { x: id === 'L' ? 1 : -1, y: 0 },
    tipPos: { x: anchorX, y: anchorY },
    restLength,
    targetRestLength: restLength,
    springK: opt.springK,
    springDamping: opt.springDamping,
    retractSpeed: opt.retractSpeed,
    thicknessScale: opt.thicknessScale,
    integrity: 1,
    isAbrading: false,
    abradePoint: null,
    isMerged: false,
    mergeTimer: 0,
    mergeMaxTime: 5,
    shootProgress: 1,
    shootHitKind: 'rock',
    targetHangingRopeId: null,
    stretchRatio: 1,
  };
}

describe('WorldGenerator', () => {
  it('generates continuous seams and guaranteed clearance across multiple chunks', () => {
    const gen = new WorldGenerator(42);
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

    // Verify hazardous spike tips exist above safe spawn zone, and none inside spawn zone
    const totalSpikes = chunks.reduce((acc, c) => acc + c.spikeTips.length, 0);
    expect(totalSpikes).toBeGreaterThan(8);
    for (const c of chunks) {
      for (const tip of c.spikeTips) {
        expect(tip.y).toBeGreaterThanOrEqual(5.2);
      }
    }

    // Verify mountain-chain walls have deep indentations and X-overlapping staggered peaks
    const allLeftX = chunks.flatMap((c) => c.leftPoints.map((p) => p.x));
    const allRightX = chunks.flatMap((c) => c.rightPoints.map((p) => p.x));
    const maxLeftX = Math.max(...allLeftX);
    const minLeftX = Math.min(...allLeftX);
    const minRightX = Math.min(...allRightX);
    const maxRightX = Math.max(...allRightX);

    // Deep indentations (large X relief on both mountain ranges)
    expect(maxLeftX - minLeftX).toBeGreaterThan(6.0);
    expect(maxRightX - minRightX).toBeGreaterThan(6.0);
    // Opposing mountain spurs overlap on the X axis across different Y elevations!
    expect(maxLeftX).toBeGreaterThan(minRightX);

    // Sweeping tectonic curves: spine drifts significantly left/right over altitude
    let minSpineX = Infinity;
    let maxSpineX = -Infinity;
    for (let y = 0; y <= 90; y += 3) {
      const sx = gen.sampleSpine(y).x;
      minSpineX = Math.min(minSpineX, sx);
      maxSpineX = Math.max(maxSpineX, sx);
    }
    expect(maxSpineX - minSpineX).toBeGreaterThan(7.5);

    // Verify strictly ascending Y along both walls (prevents folded/inverted ceiling normals)
    for (const c of chunks) {
      for (let i = 1; i < c.leftPoints.length; i++) {
        expect(c.leftPoints[i].y).toBeGreaterThan(c.leftPoints[i - 1].y);
      }
      for (let i = 1; i < c.rightPoints.length; i++) {
        expect(c.rightPoints[i].y).toBeGreaterThan(c.rightPoints[i - 1].y);
      }
    }

    // Fuel bottles spawn along the climb
    const totalBottles = chunks.reduce((acc, c) => acc + c.bottles.length, 0);
    expect(totalBottles).toBeGreaterThanOrEqual(4);
  });
});

describe('Elastic Physics & Raycasting', () => {
  it('raycasts onto both left and right spiky rock walls within max reach', () => {
    const gen = new WorldGenerator(123);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);

    const hitL = raycastRock(getSocketWorldPos(robot, 'L'), { x: -0.82, y: 0.57 }, PHYSICS.MAX_THREAD_LENGTH, chunks);
    const hitR = raycastRock(getSocketWorldPos(robot, 'R'), { x: 0.82, y: 0.57 }, PHYSICS.MAX_THREAD_LENGTH, chunks);

    expect(hitL).not.toBeNull();
    expect(hitR).not.toBeNull();
    expect(hitL!.point.x).toBeLessThan(0);
    expect(hitR!.point.x).toBeGreaterThan(0);

    const preview = computeAimPreview(robot, 'L', { x: -5, y: 4 }, chunks, 7.0);
    expect(preview.hasValidHit).toBe(true);
    expect(preview.hitKind).toBe('rock');
    expect(preview.distance).toBeLessThanOrEqual(7.0);

    // Beyond the circle -> launches as a detached flying rope arrow toward the distant rock!
    const arrowPreview = computeAimPreview(robot, 'L', { x: -5, y: 4 }, chunks, 2.0);
    expect(arrowPreview.hasValidHit).toBe(true);
    expect(arrowPreview.hitKind).toBe('arrow_rock');
    expect(arrowPreview.distance).toBeGreaterThan(2.0);
    expect(arrowPreview.maxLength).toBe(2.0);
  });

  it('hangs stably on both threads and swings like a pendulum when one leg detaches', () => {
    const gen = new WorldGenerator(99);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -3.5, 2.5, 3.6),
      R: makeThread('R', 3.5, 2.5, 3.6),
    };

    // Settle hanging on two legs for 1 second
    for (let i = 0; i < 60; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT);
    }
    expect(Math.abs(robot.pos.x)).toBeLessThan(0.25);
    expect(robot.pos.y).toBeGreaterThan(-2.0);
    expect(robot.pos.y).toBeLessThan(1.5);

    // Drop left leg -> robot should swing right under gravity on the right thread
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

  it('gently pulls the robot upward via elastic retraction when attaching higher', () => {
    const gen = new WorldGenerator(7);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0);
    const sockL = getSocketWorldPos(robot, 'L');
    const sockR = getSocketWorldPos(robot, 'R');
    const distL = Math.hypot(-2.5 - sockL.x, 4.5 - sockL.y);
    const distR = Math.hypot(2.5 - sockR.x, 4.5 - sockR.y);
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -2.5, 4.5, distL),
      R: makeThread('R', 2.5, 4.5, distR),
    };
    threads.L.targetRestLength = distL * PHYSICS.RETRACT_FACTOR;
    threads.R.targetRestLength = distR * PHYSICS.RETRACT_FACTOR;

    for (let i = 0; i < 90; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT);
    }

    expect(robot.pos.y).toBeGreaterThan(0.6);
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
      segments: [
        { ax: 2.0, ay: -5, bx: 2.0, by: 5, nx: -1, ny: 0, isSpikeEdge: false },
      ],
    };
    const detached: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: { ...makeThread('R', 0, 0, 1), status: 'DETACHED' },
    };

    // Gentle tap at 1.8 u/s -> 0 damage
    const gentleBot = makeRobot(2.0 - PHYSICS.ROBOT_RADIUS - 0.05, 0);
    gentleBot.vel.x = 1.8;
    for (let i = 0; i < 6; i++) stepPhysics(gentleBot, detached, [wallChunk], PHYSICS.FIXED_DT);
    expect(gentleBot.hull).toBe(PHYSICS.MAX_HULL);

    // Hard slam at 10 u/s -> significant speed-based damage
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

  it('frays and cracks a rope that continuously rubs against a rock obstacle', () => {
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
      segments: [
        // Protruding rock ledge sitting right across the rope line between (0.5, 0) and (0.5, 5)
        { ax: -0.5, ay: 2.5, bx: 1.5, by: 2.5, nx: 0, ny: -1, isSpikeEdge: false },
      ],
    };

    const robot = makeRobot(0, 0);
    const threads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0.52, 5.0, 4.9),
    };

    let snappedByAbrasion = false;
    for (let i = 0; i < 360; i++) {
      const res = stepPhysics(robot, threads, [obstacleChunk], PHYSICS.FIXED_DT);
      if (res.snaps.some((s) => s.reason === 'abrade')) {
        snappedByAbrasion = true;
        break;
      }
    }

    expect(snappedByAbrasion).toBe(true);
    expect(threads.R.status).toBe('DETACHED');
  });

  it('supports splicing onto the other attached rope and decays merged rope over time', () => {
    const robot = makeRobot(0, 0);
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -2.5, 4.5, 4.8),
      R: { ...makeThread('R', 0, 0, 1), status: 'DETACHED' },
    };

    // Aim Right leg directly onto the upper midpoint of attached Left rope
    const preview = computeAimPreview(robot, 'R', { x: -1.5, y: 2.4 }, [], 6.0, threads);
    expect(preview.hasValidHit).toBe(true);
    expect(preview.hitKind).toBe('rope');

    // Simulate merged rope with 2.0s life decaying to snap
    threads.R = makeThread('R', -2.5, 4.5, 4.8);
    threads.R.isMerged = true;
    threads.R.mergeMaxTime = 2.0;
    threads.R.mergeTimer = 2.0;

    let decayed = false;
    for (let i = 0; i < 150; i++) {
      const res = stepPhysics(robot, threads, [], PHYSICS.FIXED_DT);
      if (res.snaps.some((s) => s.reason === 'decay' && s.legId === 'R')) {
        decayed = true;
        break;
      }
    }
    expect(decayed).toBe(true);
    expect(threads.R.status).toBe('DETACHED');
  });

  it('launches a detached rope arrow beyond the circle, hangs from rock, and can be caught at any part', () => {
    const ceilingChunk = {
      id: 0,
      yStart: -5,
      yEnd: 20,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      bottles: [],
      biomeIndex: 0,
      segments: [
        // High ceiling 10m above the robot
        { ax: -4, ay: 10, bx: 4, by: 10, nx: 0, ny: -1, isSpikeEdge: false },
      ],
    };

    const robot = makeRobot(0, 0);
    const preview = computeAimPreview(robot, 'L', { x: -0.5, y: 10 }, [ceilingChunk], 6.0);
    expect(preview.hitKind).toBe('arrow_rock');
    expect(preview.distance).toBeGreaterThan(6.0);

    const arrows: FlyingRopeArrow[] = [
      {
        id: 1,
        origin: { ...preview.origin },
        pos: { ...preview.origin },
        dir: { x: 0, y: 1 },
        speed: ARROW_FLIGHT_SPEED,
        spoolLength: 6.5,
        thicknessScale: 1,
        traveled: 0,
        maxDist: ARROW_MAX_FLIGHT_DIST,
        hitPoint: { ...preview.hitPoint },
        hitNormal: { ...preview.hitNormal },
        hitDist: preview.distance,
      },
    ];
    const hangingRopes: HangingRope[] = [];
    let nextId = 1;

    // Fly arrow until it sticks & unfurls into a dangling 6.5m hanging rope
    for (let i = 0; i < 45; i++) {
      stepArrowsAndHangingRopes(arrows, hangingRopes, PHYSICS.FIXED_DT, () => nextId++, -20);
    }

    expect(arrows.length).toBe(0);
    expect(hangingRopes.length).toBe(1);
    const tail = getHangingRopeTail(hangingRopes[0]);
    expect(tail.y).toBeLessThan(4.2); // Hanging down ~6.5m from y=10 -> reachable inside a 4.5m circle!

    // Robot catches a mid-lower part of the hanging rope with a short 4.5m spool
    const catchPreview = computeAimPreview(
      robot,
      'L',
      { x: tail.x, y: tail.y + 0.5 },
      [ceilingChunk],
      4.5,
      undefined,
      hangingRopes
    );
    expect(catchPreview.hasValidHit).toBe(true);
    expect(catchPreview.hitKind).toBe('hanging_rope');
    expect(catchPreview.hangingRopeId).toBe(hangingRopes[0].id);
  });

  it('builds pendulum momentum when pumping swing input on a single rope', () => {
    const gen = new WorldGenerator(77);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0);
    // Hang straight below a single anchor directly above (no initial sideways swing)
    const threads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0, 3.5, 3.3),
    };

    // Pump rightward on the rope for 0.65s
    let maxX = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 40; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT, 1);
      maxX = Math.max(maxX, robot.pos.x);
      maxSpeed = Math.max(maxSpeed, Math.hypot(robot.vel.x, robot.vel.y));
    }

    expect(maxX).toBeGreaterThan(1.8);
    expect(maxSpeed).toBeGreaterThan(3.5);
    expect(robot.fuel).toBeLessThan(PHYSICS.MAX_FUEL);
  });

  it('stops thruster swing when fuel is empty and refills on bottle pickup', () => {
    const gen = new WorldGenerator(42, 2);
    const chunks = gen.ensureChunksForY(0, 36);
    const bottle = chunks.flatMap((c) => c.bottles)[0];
    expect(bottle).toBeDefined();

    const robot = makeRobot(0, 0);
    robot.fuel = 0;
    const threads: Record<LegId, ThreadState> = {
      L: { ...makeThread('L', 0, 0, 1), status: 'DETACHED' },
      R: makeThread('R', 0, 3.5, 3.3),
    };

    // With 0 fuel, pumping produces no horizontal launch
    for (let i = 0; i < 30; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT, 1, 30);
    }
    expect(Math.abs(robot.pos.x)).toBeLessThan(0.5);

    // Move robot onto the fuel bottle and verify refuel
    robot.pos.x = bottle.x;
    robot.pos.y = bottle.y;
    const picked = collectFuelBottles(robot, chunks);
    expect(picked.length).toBe(1);
    expect(bottle.collected).toBe(true);
    expect(robot.fuel).toBe(PHYSICS.FUEL_BOTTLE_AMOUNT);
  });

  it('short spools pull significantly higher and stay firmer than long stretchy spools', () => {
    const gen = new WorldGenerator(7);
    const chunks = gen.ensureChunksForY(-18, 36);

    const simulateWithSpool = (spoolLength: number): number => {
      const robot = makeRobot(0, 0);
      const sockL = getSocketWorldPos(robot, 'L');
      const sockR = getSocketWorldPos(robot, 'R');
      const distL = Math.hypot(-1.8 - sockL.x, 3.0 - sockL.y);
      const distR = Math.hypot(1.8 - sockR.x, 3.0 - sockR.y);
      const opt = buildRopeOption(1, spoolLength);
      const threads: Record<LegId, ThreadState> = {
        L: makeThread('L', -1.8, 3.0, distL, spoolLength),
        R: makeThread('R', 1.8, 3.0, distR, spoolLength),
      };
      threads.L.targetRestLength = Math.max(PHYSICS.MIN_REST_LENGTH, distL * opt.retractFactor);
      threads.R.targetRestLength = Math.max(PHYSICS.MIN_REST_LENGTH, distR * opt.retractFactor);

      for (let i = 0; i < 120; i++) {
        stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT);
      }
      return robot.pos.y;
    };

    const yShort = simulateWithSpool(3.3);
    const yLong = simulateWithSpool(8.0);
    expect(yShort).toBeGreaterThan(yLong + 0.55);
  });

  it('reaches nearby ceiling-like overhang segments cleanly within rope radius', () => {
    const robot = makeRobot(0, 0);
    const socket = getSocketWorldPos(robot, 'L');
    // Synthetic small ceiling overhang directly above-left within 2.5m reach
    const ceilingChunk = {
      id: 0,
      yStart: -5,
      yEnd: 10,
      leftPoints: [],
      rightPoints: [],
      islands: [],
      spikeTips: [],
      bottles: [],
      biomeIndex: 0,
      segments: [
        {
          ax: -2.2,
          ay: 2.3,
          bx: -0.2,
          by: 2.45,
          nx: 0.07,
          ny: -0.997,
          isSpikeEdge: false,
        },
      ],
    };

    const preview = computeAimPreview(
      robot,
      'L',
      { x: -1.0, y: 2.4 },
      [ceilingChunk],
      3.0
    );
    expect(preview.hasValidHit).toBe(true);
    expect(preview.distance).toBeLessThanOrEqual(3.0);
    expect(Math.hypot(preview.hitPoint.x - socket.x, preview.hitPoint.y - socket.y)).toBeLessThanOrEqual(3.01);
  });

  it('sways the robot noticeably with thruster even when attached by BOTH taut ropes', () => {
    const gen = new WorldGenerator(99);
    const chunks = gen.ensureChunksForY(-18, 36);
    const robot = makeRobot(0, 0.25);
    const threads: Record<LegId, ThreadState> = {
      L: makeThread('L', -3.5, 2.5, 3.5),
      R: makeThread('R', 3.5, 2.5, 3.5),
    };

    // Settle first
    for (let i = 0; i < 40; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT, 0);
    }
    const baseX = robot.pos.x;

    // Pump thruster rightward while STILL hanging by BOTH ropes
    let maxDeltaX = 0;
    for (let i = 0; i < 45; i++) {
      stepPhysics(robot, threads, chunks, PHYSICS.FIXED_DT, 1, 25);
      maxDeltaX = Math.max(maxDeltaX, robot.pos.x - baseX);
    }
    expect(maxDeltaX).toBeGreaterThan(0.75);
  });
});
