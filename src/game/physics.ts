import { PHYSICS } from './constants';
import type {
  AimPreview,
  CollisionEvent,
  FlyingRopeArrow,
  FuelBottle,
  HangingRope,
  LegId,
  PhysicsStepResult,
  RobotState,
  RockChunk,
  RockSegment,
  RopeOption,
  RopeSnapEvent,
  ThreadState,
  Vec2,
} from './types';

export const ARROW_MAX_FLIGHT_DIST = 28.0;
export const ARROW_FLIGHT_SPEED = 28.0;

export function getHangingRopeTail(rope: HangingRope): Vec2 {
  const len = rope.length * Math.max(0.05, rope.unspoolProgress);
  return {
    x: rope.anchor.x + Math.sin(rope.angle) * len,
    y: rope.anchor.y - Math.cos(rope.angle) * len,
  };
}

export interface ArrowStepEvents {
  stuck: Array<{ rope: HangingRope }>;
  missed: Array<{ pos: Vec2 }>;
}

export function stepArrowsAndHangingRopes(
  arrows: FlyingRopeArrow[],
  hangingRopes: HangingRope[],
  dt: number,
  nextHangingId: () => number,
  minKeepY: number
): ArrowStepEvents {
  const events: ArrowStepEvents = { stuck: [], missed: [] };

  // 1. Advance flying detached rope arrows
  for (let i = arrows.length - 1; i >= 0; i--) {
    const a = arrows[i];
    const step = a.speed * dt;
    a.traveled += step;

    if (a.hitPoint && a.traveled >= a.hitDist) {
      // Arrow stuck to distant rock! Converts into a dangling hanging rope!
      const impactSway = Math.max(-0.55, Math.min(0.55, a.dir.x * 0.45));
      const newRope: HangingRope = {
        id: nextHangingId(),
        anchor: { ...a.hitPoint },
        anchorNormal: { ...a.hitNormal },
        length: a.spoolLength,
        thicknessScale: a.thicknessScale,
        angle: impactSway * 0.35,
        omega: impactSway * 2.4,
        unspoolProgress: 0.12,
      };
      hangingRopes.push(newRope);
      events.stuck.push({ rope: newRope });
      arrows.splice(i, 1);
      continue;
    }

    if (a.traveled >= a.maxDist) {
      events.missed.push({ pos: { ...a.pos } });
      arrows.splice(i, 1);
      continue;
    }

    a.pos.x = a.origin.x + a.dir.x * a.traveled;
    a.pos.y = a.origin.y + a.dir.y * a.traveled;
  }

  // 2. Step dangling hanging ropes (unfurl + damped pendulum sway)
  const g = Math.abs(PHYSICS.GRAVITY);
  for (let i = hangingRopes.length - 1; i >= 0; i--) {
    const r = hangingRopes[i];
    if (r.anchor.y < minKeepY) {
      hangingRopes.splice(i, 1);
      continue;
    }
    if (r.unspoolProgress < 1) {
      r.unspoolProgress = Math.min(1, r.unspoolProgress + dt * 4.2);
    }
    const effLen = Math.max(1.0, r.length * r.unspoolProgress);
    const alpha = -(g / effLen) * Math.sin(r.angle) - 1.65 * r.omega;
    r.omega += alpha * dt;
    r.angle += r.omega * dt;
  }

  // Keep hanging rope count tidy if player fires tons of them
  while (hangingRopes.length > 14) {
    hangingRopes.shift();
  }

  return events;
}

/**
 * Computes material properties for a tether spool based on its length:
 * - Short spools: thick, firm, high-tension power winches (strong upward pull, low sag)
 * - Long spools: thin, stretchy bungee lines (long reach, lively stretch, gentle pull)
 */
export function buildRopeOption(id: number, rawLength: number): RopeOption {
  const length = Math.round(rawLength * 10) / 10;
  const t = Math.max(0, Math.min(1, (length - 3.0) / (8.0 - 3.0)));

  const springK = 84 - t * 50; // 84 (short/firm) -> 34 (long/stretchy)
  const springDamping = 7.2 - t * 3.6; // 7.2 -> 3.6
  const retractFactor = 0.68 + t * 0.24; // 0.68 (32% hoist!) -> 0.92 (8% gentle)
  const retractSpeed = 5.2 - t * 2.6; // 5.2 -> 2.6
  const thicknessScale = 1.32 - t * 0.54; // 1.32 (thick) -> 0.78 (thin)
  const pullTier: 1 | 2 | 3 = length <= 4.6 ? 3 : length <= 6.3 ? 2 : 1;

  return {
    id,
    length,
    springK,
    springDamping,
    retractFactor,
    retractSpeed,
    thicknessScale,
    pullTier,
  };
}

export function getSocketWorldPos(robot: RobotState, leg: LegId): Vec2 {
  const local = leg === 'L' ? PHYSICS.SOCKET_L : PHYSICS.SOCKET_R;
  const c = Math.cos(robot.angle);
  const s = Math.sin(robot.angle);
  return {
    x: robot.pos.x + local.x * c - local.y * s,
    y: robot.pos.y + local.x * s + local.y * c,
  };
}

export interface RayHit {
  point: Vec2;
  normal: Vec2;
  distance: number;
  segment: RockSegment;
}

export function raycastRock(
  origin: Vec2,
  dir: Vec2,
  maxDist: number,
  chunks: RockChunk[]
): RayHit | null {
  let bestT = maxDist;
  let bestHit: RayHit | null = null;

  const minY = origin.y - maxDist - 1;
  const maxY = origin.y + maxDist + 1;

  for (const chunk of chunks) {
    if (chunk.yEnd < minY || chunk.yStart > maxY) continue;

    for (const seg of chunk.segments) {
      const sx = seg.bx - seg.ax;
      const sy = seg.by - seg.ay;
      const denom = dir.x * sy - dir.y * sx;
      if (Math.abs(denom) < 1e-6) continue;

      const qpx = seg.ax - origin.x;
      const qpy = seg.ay - origin.y;
      const t = (qpx * sy - qpy * sx) / denom;
      if (t < 0.08 || t > bestT) continue;

      const u = (qpx * dir.y - qpy * dir.x) / denom;
      if (u < -0.002 || u > 1.002) continue;

      const facing = dir.x * seg.nx + dir.y * seg.ny;
      const nx = facing <= 0 ? seg.nx : -seg.nx;
      const ny = facing <= 0 ? seg.ny : -seg.ny;

      bestT = t;
      bestHit = {
        point: {
          x: origin.x + dir.x * t,
          y: origin.y + dir.y * t,
        },
        normal: { x: nx, y: ny },
        distance: t,
        segment: seg,
      };
    }
  }

  return bestHit;
}

function closestPointOnPoints(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minT = 0,
  maxT = 1
): { point: Vec2; t: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 1e-8) return { point: { x: ax, y: ay }, t: minT };
  const rawT = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
  const t = Math.max(minT, Math.min(maxT, rawT));
  return {
    point: { x: ax + abx * t, y: ay + aby * t },
    t,
  };
}

function segmentIntersectionPoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): Vec2 | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: ax + rX * t, y: ay + rY * t };
  }
  return null;
}

function segmentToSegmentDist(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): { dist: number; point: Vec2 } {
  const inter = segmentIntersectionPoint(ax, ay, bx, by, cx, cy, dx, dy);
  if (inter) return { dist: 0, point: inter };

  const c1 = closestPointOnPoints(ax, ay, cx, cy, dx, dy).point;
  const c2 = closestPointOnPoints(bx, by, cx, cy, dx, dy).point;
  const c3 = closestPointOnPoints(cx, cy, ax, ay, bx, by).point;
  const c4 = closestPointOnPoints(dx, dy, ax, ay, bx, by).point;

  const candidates: Array<{ d: number; p: Vec2 }> = [
    { d: Math.hypot(ax - c1.x, ay - c1.y), p: c1 },
    { d: Math.hypot(bx - c2.x, by - c2.y), p: c2 },
    { d: Math.hypot(cx - c3.x, cy - c3.y), p: c3 },
    { d: Math.hypot(dx - c4.x, dy - c4.y), p: c4 },
  ];
  candidates.sort((m, n) => m.d - n.d);
  return { dist: candidates[0].d, point: candidates[0].p };
}

export function computeAimPreview(
  robot: RobotState,
  activeLeg: LegId,
  crosshairWorld: Vec2,
  chunks: RockChunk[],
  maxLength: number = PHYSICS.MAX_THREAD_LENGTH,
  threads?: Record<LegId, ThreadState>,
  hangingRopes?: HangingRope[]
): AimPreview {
  const origin = getSocketWorldPos(robot, activeLeg);
  let dx = crosshairWorld.x - origin.x;
  let dy = crosshairWorld.y - origin.y;
  let len = Math.hypot(dx, dy);

  if (len < 0.05) {
    dx = activeLeg === 'L' ? -0.7 : 0.7;
    dy = 0.7;
    len = Math.hypot(dx, dy);
  }

  const dir = { x: dx / len, y: dy / len };
  const maxLen = maxLength;

  // 1. Check rock surface hit inside direct circle (maxLen)
  let rockHit = raycastRock(origin, dir, maxLen, chunks);

  // Subtle mobile-friendly edge assist for rock surfaces inside circle
  if (!rockHit && len <= maxLen + 0.5) {
    let bestSnapDist = 0.42;
    let snapTarget: Vec2 | null = null;
    for (const chunk of chunks) {
      if (chunk.yEnd < origin.y - maxLen - 2 || chunk.yStart > origin.y + maxLen + 2) continue;
      for (const seg of chunk.segments) {
        const cp = closestPointOnSegment(crosshairWorld.x, crosshairWorld.y, seg);
        const distToCursor = Math.hypot(cp.x - crosshairWorld.x, cp.y - crosshairWorld.y);
        if (distToCursor < bestSnapDist) {
          const distToOrigin = Math.hypot(cp.x - origin.x, cp.y - origin.y);
          if (distToOrigin <= maxLen && distToOrigin > 0.3) {
            bestSnapDist = distToCursor;
            snapTarget = cp;
          }
        }
      }
    }
    if (snapTarget) {
      const sdx = snapTarget.x - origin.x;
      const sdy = snapTarget.y - origin.y;
      const slen = Math.hypot(sdx, sdy) || 1;
      rockHit = raycastRock(origin, { x: sdx / slen, y: sdy / slen }, maxLen, chunks);
    }
  }

  const rayEnd = {
    x: origin.x + dir.x * maxLen,
    y: origin.y + dir.y * maxLen,
  };

  // 2. Check catching ANY part of a dangling HangingRope inside the circle!
  if (hangingRopes && hangingRopes.length > 0) {
    let bestHangingScore = Infinity;
    let bestHanging: { rope: HangingRope; point: Vec2; dist: number } | null = null;

    for (const rope of hangingRopes) {
      const tail = getHangingRopeTail(rope);
      // Closest point on the hanging rope to crosshair (any part from near anchor to dangling end!)
      const nearCursor = closestPointOnPoints(
        crosshairWorld.x,
        crosshairWorld.y,
        rope.anchor.x,
        rope.anchor.y,
        tail.x,
        tail.y,
        0.04,
        1.0
      );
      const cursorDist = Math.hypot(
        nearCursor.point.x - crosshairWorld.x,
        nearCursor.point.y - crosshairWorld.y
      );
      const originDist = Math.hypot(
        nearCursor.point.x - origin.x,
        nearCursor.point.y - origin.y
      );

      let candidate: Vec2 | null = null;
      let score = cursorDist;

      if (cursorDist <= 0.85 && originDist >= 0.35 && originDist <= maxLen) {
        candidate = nearCursor.point;
      } else {
        // Also check direct ray intersection with the hanging rope inside circle
        const inter = segmentIntersectionPoint(
          origin.x,
          origin.y,
          rayEnd.x,
          rayEnd.y,
          rope.anchor.x,
          rope.anchor.y,
          tail.x,
          tail.y
        );
        if (inter) {
          const d = Math.hypot(inter.x - origin.x, inter.y - origin.y);
          if (d >= 0.35 && d <= maxLen && (!rockHit || d < rockHit.distance + 0.25)) {
            candidate = inter;
            score = 0.5 + d * 0.05;
          }
        }
      }

      if (candidate) {
        const cdx = candidate.x - origin.x;
        const cdy = candidate.y - origin.y;
        const cDist = Math.hypot(cdx, cdy) || 1;
        const blocker = raycastRock(
          origin,
          { x: cdx / cDist, y: cdy / cDist },
          Math.max(0.1, cDist - 0.14),
          chunks
        );
        if (!blocker && score < bestHangingScore) {
          bestHangingScore = score;
          bestHanging = { rope, point: candidate, dist: cDist };
        }
      }
    }

    if (bestHanging) {
      const sdx = bestHanging.point.x - origin.x;
      const sdy = bestHanging.point.y - origin.y;
      const sDist = bestHanging.dist || 1;
      return {
        crosshair: crosshairWorld,
        origin,
        maxLength: maxLen,
        hasValidHit: true,
        hitKind: 'hanging_rope',
        hangingRopeId: bestHanging.rope.id,
        hitPoint: bestHanging.point,
        hitNormal: { x: -sdx / sDist, y: -sdy / sDist },
        rayEnd,
        distance: sDist,
      };
    }
  }

  // 3. Check splicing onto the robot's OTHER attached rope inside the circle
  if (threads) {
    const otherLeg: LegId = activeLeg === 'L' ? 'R' : 'L';
    const otherThread = threads[otherLeg];
    if (otherThread.status === 'ATTACHED') {
      const otherSocket = getSocketWorldPos(robot, otherLeg);
      const otherAnchor = otherThread.anchor;
      const ropeLen = Math.hypot(otherAnchor.x - otherSocket.x, otherAnchor.y - otherSocket.y);

      if (ropeLen > 0.9) {
        const nearCursor = closestPointOnPoints(
          crosshairWorld.x,
          crosshairWorld.y,
          otherSocket.x,
          otherSocket.y,
          otherAnchor.x,
          otherAnchor.y,
          0.25,
          0.96
        );
        const cursorToRopeDist = Math.hypot(
          nearCursor.point.x - crosshairWorld.x,
          nearCursor.point.y - crosshairWorld.y
        );
        const originToSpliceDist = Math.hypot(
          nearCursor.point.x - origin.x,
          nearCursor.point.y - origin.y
        );

        if (
          cursorToRopeDist <= 0.65 &&
          originToSpliceDist >= 0.55 &&
          originToSpliceDist <= maxLen
        ) {
          const sdx = nearCursor.point.x - origin.x;
          const sdy = nearCursor.point.y - origin.y;
          const sDist = originToSpliceDist || 1;
          const blocker = raycastRock(
            origin,
            { x: sdx / sDist, y: sdy / sDist },
            Math.max(0.1, sDist - 0.12),
            chunks
          );
          if (!blocker) {
            return {
              crosshair: crosshairWorld,
              origin,
              maxLength: maxLen,
              hasValidHit: true,
              hitKind: 'rope',
              hangingRopeId: null,
              hitPoint: nearCursor.point,
              hitNormal: { x: -sdx / sDist, y: -sdy / sDist },
              rayEnd,
              distance: sDist,
            };
          }
        }
      }
    }
  }

  // 4. Direct rock hit inside circle
  if (rockHit) {
    return {
      crosshair: crosshairWorld,
      origin,
      maxLength: maxLen,
      hasValidHit: true,
      hitKind: 'rock',
      hangingRopeId: null,
      hitPoint: rockHit.point,
      hitNormal: rockHit.normal,
      rayEnd,
      distance: rockHit.distance,
    };
  }

  // 5. Beyond the circle -> ANY distance can be fired as a detached flying rope arrow!
  const distantRockHit = raycastRock(origin, dir, ARROW_MAX_FLIGHT_DIST, chunks);
  if (distantRockHit) {
    return {
      crosshair: crosshairWorld,
      origin,
      maxLength: maxLen,
      hasValidHit: true,
      hitKind: 'arrow_rock',
      hangingRopeId: null,
      hitPoint: distantRockHit.point,
      hitNormal: distantRockHit.normal,
      rayEnd,
      distance: distantRockHit.distance,
    };
  }

  return {
    crosshair: crosshairWorld,
    origin,
    maxLength: maxLen,
    hasValidHit: false,
    hitKind: 'arrow_miss',
    hangingRopeId: null,
    hitPoint: {
      x: origin.x + dir.x * ARROW_MAX_FLIGHT_DIST,
      y: origin.y + dir.y * ARROW_MAX_FLIGHT_DIST,
    },
    hitNormal: { x: -dir.x, y: -dir.y },
    rayEnd,
    distance: ARROW_MAX_FLIGHT_DIST,
  };
}

/**
 * Samples rays across the upper hemisphere from origin to find the closest reachable rock distance,
 * used so random rope deals always include at least one viable length.
 */
export function findNearestUpwardRockDistance(
  origin: Vec2,
  chunks: RockChunk[],
  maxSearchDist = 10.5
): number {
  let nearest = maxSearchDist;
  const rays = 14;
  for (let i = 0; i <= rays; i++) {
    const angle = -0.26 + (i / rays) * (Math.PI + 0.52);
    const hit = raycastRock(origin, { x: Math.cos(angle), y: Math.sin(angle) }, maxSearchDist, chunks);
    if (hit && hit.distance < nearest) {
      nearest = hit.distance;
    }
  }
  return nearest;
}

export function collectFuelBottles(robot: RobotState, chunks: RockChunk[]): FuelBottle[] {
  const collected: FuelBottle[] = [];
  for (const chunk of chunks) {
    if (chunk.yEnd < robot.pos.y - 3 || chunk.yStart > robot.pos.y + 3) continue;
    for (const bottle of chunk.bottles) {
      if (bottle.collected) continue;
      const pickupR = robot.radius + bottle.radius + 0.16;
      const dx = robot.pos.x - bottle.x;
      const dy = robot.pos.y - bottle.y;
      if (dx * dx + dy * dy <= pickupR * pickupR) {
        bottle.collected = true;
        robot.fuel = Math.min(robot.maxFuel, robot.fuel + bottle.amount);
        collected.push(bottle);
      }
    }
  }
  return collected;
}

function closestPointOnSegment(px: number, py: number, seg: RockSegment): Vec2 {
  const abx = seg.bx - seg.ax;
  const aby = seg.by - seg.ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 1e-8) return { x: seg.ax, y: seg.ay };
  const t = Math.max(0, Math.min(1, ((px - seg.ax) * abx + (py - seg.ay) * aby) / abLenSq));
  return {
    x: seg.ax + abx * t,
    y: seg.ay + aby * t,
  };
}

function findRopeObstacleContact(
  socket: Vec2,
  anchor: Vec2,
  chunks: RockChunk[]
): Vec2 | null {
  const dx = anchor.x - socket.x;
  const dy = anchor.y - socket.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.7) return null;

  // Trim ends so the anchor's own attachment rock face & robot shoulder don't falsely abrade the rope
  const startTrim = Math.min(0.18, 0.25 / len);
  const endTrim = Math.min(0.16, 0.28 / len);
  const ax = socket.x + dx * startTrim;
  const ay = socket.y + dy * startTrim;
  const bx = anchor.x - dx * endTrim;
  const by = anchor.y - dy * endTrim;

  const minY = Math.min(ay, by) - 0.5;
  const maxY = Math.max(ay, by) + 0.5;

  let bestDist = 0.085;
  let bestPoint: Vec2 | null = null;

  for (const chunk of chunks) {
    if (chunk.yEnd < minY || chunk.yStart > maxY) continue;
    for (const seg of chunk.segments) {
      const segMinY = Math.min(seg.ay, seg.by);
      const segMaxY = Math.max(seg.ay, seg.by);
      if (segMaxY < minY || segMinY > maxY) continue;

      const res = segmentToSegmentDist(ax, ay, bx, by, seg.ax, seg.ay, seg.bx, seg.by);
      if (res.dist < bestDist) {
        bestDist = res.dist;
        bestPoint = res.point;
        if (bestDist === 0) return bestPoint;
      }
    }
  }

  return bestPoint;
}

export function stepPhysics(
  robot: RobotState,
  threads: Record<LegId, ThreadState>,
  chunks: RockChunk[],
  dt: number,
  swingInput = 0,
  fuelBurnRate = 28
): PhysicsStepResult {
  const collisions: CollisionEvent[] = [];
  const snaps: RopeSnapEvent[] = [];
  const subDt = dt / PHYSICS.SUBSTEPS;

  const effectiveSwing =
    Math.abs(swingInput) > 0.01 && robot.fuel > 0 ? Math.max(-1, Math.min(1, swingInput)) : 0;

  if (effectiveSwing !== 0) {
    robot.fuel = Math.max(0, robot.fuel - Math.abs(effectiveSwing) * fuelBurnRate * dt);
  }

  if (robot.invulnTimer > 0) {
    robot.invulnTimer = Math.max(0, robot.invulnTimer - dt);
  }
  if (robot.winceTimer > 0) {
    robot.winceTimer = Math.max(0, robot.winceTimer - dt);
  }

  // Update rope obstacle abrasion and merged-rope deterioration timers once per frame
  const robotSpeed = Math.hypot(robot.vel.x, robot.vel.y);
  for (const legId of ['L', 'R'] as const) {
    const thread = threads[legId];
    if (thread.status !== 'ATTACHED') {
      thread.isAbrading = false;
      thread.abradePoint = null;
      continue;
    }

    const sock = getSocketWorldPos(robot, legId);

    // 1. Merged/spliced rope countdown deterioration
    if (thread.isMerged) {
      thread.mergeTimer = Math.max(0, thread.mergeTimer - dt);
      if (thread.mergeTimer <= 0) {
        thread.status = 'DETACHED';
        thread.isMerged = false;
        thread.isAbrading = false;
        thread.abradePoint = null;
        snaps.push({
          legId,
          reason: 'decay',
          point: {
            x: (sock.x + thread.anchor.x) * 0.5,
            y: (sock.y + thread.anchor.y) * 0.5,
          },
        });
        continue;
      }
    }

    // 2. Rope touching/rubbing against an obstacle thins until it cracks!
    const contact = findRopeObstacleContact(sock, thread.anchor, chunks);
    if (contact) {
      thread.isAbrading = true;
      thread.abradePoint = contact;
      const drain =
        (PHYSICS.ROPE_ABRADE_BASE_RATE + robotSpeed * PHYSICS.ROPE_ABRADE_SPEED_RATE) * dt;
      thread.integrity = Math.max(0, thread.integrity - drain);

      if (thread.integrity <= 0) {
        thread.status = 'DETACHED';
        thread.isMerged = false;
        thread.isAbrading = false;
        thread.abradePoint = null;
        snaps.push({
          legId,
          reason: 'abrade',
          point: contact,
        });
      }
    } else {
      thread.isAbrading = false;
      thread.abradePoint = null;
    }
  }

  // Collect nearby segments once per frame for body collision speed
  const nearbySegments: RockSegment[] = [];
  const cullPad = 3.5;

  for (const chunk of chunks) {
    if (chunk.yEnd < robot.pos.y - cullPad || chunk.yStart > robot.pos.y + cullPad) continue;
    for (const seg of chunk.segments) {
      const segMinY = Math.min(seg.ay, seg.by);
      const segMaxY = Math.max(seg.ay, seg.by);
      if (segMaxY < robot.pos.y - cullPad || segMinY > robot.pos.y + cullPad) continue;
      nearbySegments.push(seg);
    }
  }

  let bestRockEvent: CollisionEvent | null = null;

  for (let s = 0; s < PHYSICS.SUBSTEPS; s++) {
    let fx = 0;
    let fy = PHYSICS.ROBOT_MASS * PHYSICS.GRAVITY;
    let torque = 0;

    let attachedCount = 0;
    let singleAttachedThread: ThreadState | null = null;

    for (const legId of ['L', 'R'] as const) {
      const thread = threads[legId];
      if (thread.status !== 'ATTACHED') {
        thread.stretchRatio = 0;
        continue;
      }
      attachedCount++;
      singleAttachedThread = thread;

      if (thread.restLength > thread.targetRestLength) {
        thread.restLength = Math.max(
          thread.targetRestLength,
          thread.restLength - thread.retractSpeed * subDt
        );
      }

      const socket = getSocketWorldPos(robot, legId);
      const rx = socket.x - robot.pos.x;
      const ry = socket.y - robot.pos.y;

      const dx = thread.anchor.x - socket.x;
      const dy = thread.anchor.y - socket.y;
      const dist = Math.hypot(dx, dy);

      thread.stretchRatio = dist / Math.max(0.05, thread.restLength);

      if (dist > thread.restLength && dist > 1e-4) {
        const ux = dx / dist;
        const uy = dy / dist;

        const stretch = dist - thread.restLength;
        const vSockX = robot.vel.x - robot.omega * ry;
        const vSockY = robot.vel.y + robot.omega * rx;
        const stretchRate = -(vSockX * ux + vSockY * uy);

        let tension = thread.springK * stretch + thread.springDamping * stretchRate;

        const softMax = Math.min(
          PHYSICS.MAX_THREAD_LENGTH * 1.25,
          thread.restLength * PHYSICS.MAX_STRETCH_MULT
        );
        if (dist > softMax) {
          const over = dist - softMax;
          tension += thread.springK * 3.5 * over;
        }

        if (tension > 0) {
          const tfx = tension * ux;
          const tfy = tension * uy;
          fx += tfx;
          fy += tfy;
          torque += rx * tfy - ry * tfx;
        }
      }
    }

    // Player-controlled thruster rope-swinging (works on BOTH 1 rope and 2 ropes!)
    if (effectiveSwing !== 0) {
      const clampedInput = effectiveSwing;

      if (attachedCount === 1 && singleAttachedThread) {
        const rx = robot.pos.x - singleAttachedThread.anchor.x;
        const ry = robot.pos.y - singleAttachedThread.anchor.y;
        const rLen = Math.hypot(rx, ry);

        if (rLen > 0.25) {
          let tx = -ry / rLen;
          let ty = rx / rLen;
          if (ry > 0.3) {
            tx = 1;
            ty = 0;
          } else {
            ty = Math.max(-0.55, Math.min(0.62, ty));
            const tLen = Math.hypot(tx, ty) || 1;
            tx /= tLen;
            ty /= tLen;
          }

          const dirX = tx * clampedInput;
          const dirY = ty * clampedInput;
          const speedAlongDir = robot.vel.x * dirX + robot.vel.y * dirY;
          const speedFactor = Math.max(
            0.18,
            1 - Math.max(0, speedAlongDir) / PHYSICS.SWING_MAX_SPEED
          );

          const thrust = PHYSICS.SWING_THRUST * speedFactor;
          fx += dirX * thrust;
          fy += dirY * thrust;
          torque -= clampedInput * 1.15;
        }
      } else if (attachedCount === 2) {
        const speedAlongX = robot.vel.x * Math.sign(clampedInput);
        const speedFactor = Math.max(
          0.25,
          1 - Math.max(0, speedAlongX) / (PHYSICS.SWING_MAX_SPEED * 0.9)
        );
        const midX = (threads.L.anchor.x + threads.R.anchor.x) * 0.5;
        const midY = (threads.L.anchor.y + threads.R.anchor.y) * 0.5;
        const rx = robot.pos.x - midX;
        const ry = robot.pos.y - midY;
        const rLen = Math.hypot(rx, ry) || 1;
        let tx = ry < -0.15 ? -ry / rLen : 1;
        let ty = ry < -0.15 ? Math.max(-0.35, Math.min(0.45, rx / rLen)) : 0;
        const tLen = Math.hypot(tx, ty) || 1;
        tx /= tLen;
        ty /= tLen;

        const thrust = PHYSICS.SWING_THRUST * PHYSICS.SWING_TWO_ROPE_MULT * speedFactor;
        fx += clampedInput * tx * thrust;
        fy += clampedInput * ty * thrust;
        torque -= clampedInput * 1.45;
      } else {
        fx += clampedInput * PHYSICS.SWING_THRUST * 0.45;
      }
    }

    fx -= robot.vel.x * PHYSICS.LINEAR_DRAG;
    fy -= robot.vel.y * PHYSICS.LINEAR_DRAG;

    const uprightGain =
      attachedCount === 2 ? PHYSICS.UPRIGHT_TORQUE * 1.4 : PHYSICS.UPRIGHT_TORQUE * 0.65;
    torque -= Math.sin(robot.angle) * uprightGain;
    torque -= robot.omega * PHYSICS.ANGULAR_DRAG;

    robot.vel.x += (fx / PHYSICS.ROBOT_MASS) * subDt;
    robot.vel.y += (fy / PHYSICS.ROBOT_MASS) * subDt;
    robot.omega += (torque / PHYSICS.ROBOT_INERTIA) * subDt;

    robot.omega = Math.max(-10, Math.min(10, robot.omega));
    const speed = Math.hypot(robot.vel.x, robot.vel.y);
    if (speed > 28) {
      robot.vel.x = (robot.vel.x / speed) * 28;
      robot.vel.y = (robot.vel.y / speed) * 28;
    }

    robot.pos.x += robot.vel.x * subDt;
    robot.pos.y += robot.vel.y * subDt;
    robot.angle += robot.omega * subDt;

    if (robot.angle > Math.PI) robot.angle -= Math.PI * 2;
    if (robot.angle < -Math.PI) robot.angle += Math.PI * 2;

    // Resolve collisions against cavern rock walls + speed-based hull damage!
    for (const seg of nearbySegments) {
      const cp = closestPointOnSegment(robot.pos.x, robot.pos.y, seg);
      const dx = robot.pos.x - cp.x;
      const dy = robot.pos.y - cp.y;
      const dist = Math.hypot(dx, dy);

      if (dist < robot.radius) {
        let nx: number;
        let ny: number;
        if (dist > 1e-5) {
          nx = dx / dist;
          ny = dy / dist;
          if (nx * seg.nx + ny * seg.ny < -0.25) {
            nx = seg.nx;
            ny = seg.ny;
          }
        } else {
          nx = seg.nx;
          ny = seg.ny;
        }

        const penetration = robot.radius - dist;
        robot.pos.x += nx * penetration;
        robot.pos.y += ny * penetration;

        const vn = robot.vel.x * nx + robot.vel.y * ny;
        if (vn < 0) {
          const impactSpeed = -vn;

          robot.vel.x -= (1 + PHYSICS.ROCK_RESTITUTION) * vn * nx;
          robot.vel.y -= (1 + PHYSICS.ROCK_RESTITUTION) * vn * ny;

          const tx = -ny;
          const ty = nx;
          const vt = robot.vel.x * tx + robot.vel.y * ty;
          robot.vel.x -= vt * (1 - PHYSICS.ROCK_FRICTION) * tx;
          robot.vel.y -= vt * (1 - PHYSICS.ROCK_FRICTION) * ty;
          robot.omega += (vt * 0.28) / Math.max(0.2, robot.radius);

          let damage = 0;
          if (impactSpeed >= PHYSICS.WALL_DAMAGE_MIN_SPEED && robot.invulnTimer <= 0) {
            damage = Math.min(
              44,
              (impactSpeed - (PHYSICS.WALL_DAMAGE_MIN_SPEED - 0.2)) * PHYSICS.WALL_DAMAGE_SCALE
            );
            robot.hull = Math.max(0, robot.hull - damage);
            robot.invulnTimer = PHYSICS.DAMAGE_COOLDOWN;
            robot.winceTimer = Math.max(robot.winceTimer, Math.min(0.65, 0.22 + damage * 0.014));
          }

          if (impactSpeed > 1.5 || damage > 0) {
            if (!bestRockEvent || damage > bestRockEvent.damage || impactSpeed > bestRockEvent.impactSpeed) {
              bestRockEvent = {
                type: 'rock',
                point: cp,
                normal: { x: nx, y: ny },
                impactSpeed,
                damage,
              };
            }
          }
        }
      }
    }
  }

  if (bestRockEvent) {
    collisions.push(bestRockEvent);
  }

  return { collisions, snaps };
}
