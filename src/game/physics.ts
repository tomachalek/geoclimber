import { PHYSICS } from './constants';
import type {
  AimPreview,
  CollisionEvent,
  FuelBottle,
  LegId,
  PhysicsStepResult,
  RobotState,
  RockChunk,
  RockSegment,
  RopeSnapEvent,
  ThreadState,
  Vec2,
} from './types';

/**
 * Computes initial launch stretch damage (0..100%) when shooting a rope of natural length `naturalLength`
 * to a rock surface at `attachDist`:
 * - attachDist <= naturalLength -> 0% damage (no stretch, no upward pull)
 * - attachDist > naturalLength -> non-linear elastic stretch damage
 * - excessRatio >= maxExcessRatio (or >= ROPE_ABSOLUTE_MAX_DIST) -> 100% (instant crack!)
 */
export function computeInitialStretchDamage(
  attachDist: number,
  naturalLength: number,
  maxExcessRatio = 1.85
): number {
  if (attachDist >= PHYSICS.ROPE_ABSOLUTE_MAX_DIST) return 100;
  if (attachDist <= naturalLength) return 0;
  const excessRatio = (attachDist - naturalLength) / Math.max(0.5, naturalLength);
  const dmg =
    100 * Math.pow(excessRatio / Math.max(0.25, maxExcessRatio), PHYSICS.STRETCH_DAMAGE_EXPONENT);
  return dmg >= 99.5 ? 100 : dmg;
}

export function computeRopeMaterial(naturalLength: number): {
  springK: number;
  springDamping: number;
  retractSpeed: number;
  thicknessScale: number;
} {
  const t = Math.max(
    0,
    Math.min(
      1,
      (naturalLength - PHYSICS.ROPE_MIN_NATURAL_LEN) /
        (PHYSICS.ROPE_MAX_NATURAL_LEN - PHYSICS.ROPE_MIN_NATURAL_LEN)
    )
  );
  return {
    springK: 50 - t * 14, // 50 (short firm bungee) -> 36 (longer elastic bungee)
    springDamping: 6.4 - t * 1.2, // 6.4 -> 5.2
    retractSpeed: PHYSICS.BUNGEE_CONTRACT_SPEED + (1 - t) * 2.0,
    thicknessScale: 1.18 - t * 0.28,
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

export function findNearestUpwardRockDistance(
  origin: Vec2,
  chunks: RockChunk[],
  maxSearchDist = 12.0
): number {
  let nearest = maxSearchDist;
  const rays = 14;
  for (let i = 0; i <= rays; i++) {
    const angle = -0.26 + (i / rays) * (Math.PI + 0.52);
    const hit = raycastRock(
      origin,
      { x: Math.cos(angle), y: Math.sin(angle) },
      maxSearchDist,
      chunks
    );
    if (hit && hit.distance < nearest) {
      nearest = hit.distance;
    }
  }
  return nearest;
}

function closestPointOnPoints(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): Vec2 {
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 1e-8) return { x: ax, y: ay };
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq));
  return { x: ax + abx * t, y: ay + aby * t };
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

  const c1 = closestPointOnPoints(ax, ay, cx, cy, dx, dy);
  const c2 = closestPointOnPoints(bx, by, cx, cy, dx, dy);
  const c3 = closestPointOnPoints(cx, cy, ax, ay, bx, by);
  const c4 = closestPointOnPoints(dx, dy, ax, ay, bx, by);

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
  naturalLength: number,
  maxExcessRatio = 1.85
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
  const maxSnapDist = Math.min(
    PHYSICS.ROPE_ABSOLUTE_MAX_DIST,
    naturalLength * (1 + maxExcessRatio)
  );
  const maxSearch = 28.0;

  let hit = raycastRock(origin, dir, maxSearch, chunks);

  // Subtle edge assist when cursor is right next to a reachable rock face
  if ((!hit || hit.distance > maxSnapDist) && len <= maxSnapDist) {
    let bestSnapDist = 0.42;
    let snapTarget: Vec2 | null = null;
    for (const chunk of chunks) {
      if (chunk.yEnd < origin.y - maxSnapDist - 2 || chunk.yStart > origin.y + maxSnapDist + 2) {
        continue;
      }
      for (const seg of chunk.segments) {
        const cp = closestPointOnSegment(crosshairWorld.x, crosshairWorld.y, seg);
        const distToCursor = Math.hypot(cp.x - crosshairWorld.x, cp.y - crosshairWorld.y);
        if (distToCursor < bestSnapDist) {
          const distToOrigin = Math.hypot(cp.x - origin.x, cp.y - origin.y);
          if (distToOrigin < maxSnapDist && distToOrigin > 0.3) {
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
      const snappedHit = raycastRock(origin, { x: sdx / slen, y: sdy / slen }, maxSearch, chunks);
      if (snappedHit && (!hit || snappedHit.distance < hit.distance)) {
        hit = snappedHit;
      }
    }
  }

  if (hit) {
    const initialDmg = computeInitialStretchDamage(hit.distance, naturalLength, maxExcessRatio);
    const predictedHealth = Math.max(0, 100 - initialDmg);
    if (predictedHealth > 0) {
      return {
        crosshair: crosshairWorld,
        origin,
        naturalLength,
        hasValidHit: true,
        willSnapInstantly: false,
        predictedHealth,
        hitPoint: hit.point,
        hitNormal: hit.normal,
        distance: hit.distance,
      };
    }

    // Over-stretched past breaking point -> instant crack!
    const snapDist = Math.min(hit.distance, maxSnapDist);
    return {
      crosshair: crosshairWorld,
      origin,
      naturalLength,
      hasValidHit: false,
      willSnapInstantly: true,
      predictedHealth: 0,
      hitPoint: {
        x: origin.x + dir.x * snapDist,
        y: origin.y + dir.y * snapDist,
      },
      hitNormal: { x: -dir.x, y: -dir.y },
      distance: hit.distance,
    };
  }

  return {
    crosshair: crosshairWorld,
    origin,
    naturalLength,
    hasValidHit: false,
    willSnapInstantly: true,
    predictedHealth: 0,
    hitPoint: {
      x: origin.x + dir.x * maxSnapDist,
      y: origin.y + dir.y * maxSnapDist,
    },
    hitNormal: { x: -dir.x, y: -dir.y },
    distance: maxSnapDist,
  };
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
  fuelBurnRate = 28,
  tickRopeWear = true,
  fatigueMult = 1.0,
  maxExcessRatio = 1.85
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

  // Check rope obstacle abrasion once per frame (NO time-based degradation when resting cleanly!)
  const robotSpeed = Math.hypot(robot.vel.x, robot.vel.y);
  for (const legId of ['L', 'R'] as const) {
    const thread = threads[legId];
    if (thread.status !== 'ATTACHED') {
      thread.isAbrading = false;
      thread.abradePoint = null;
      continue;
    }

    const sock = getSocketWorldPos(robot, legId);
    const contact = findRopeObstacleContact(sock, thread.anchor, chunks);
    thread.isAbrading = contact !== null;
    thread.abradePoint = contact;

    if (tickRopeWear && contact) {
      const abradeDmg =
        (PHYSICS.ROPE_ABRADE_HEALTH_BASE + robotSpeed * PHYSICS.ROPE_ABRADE_HEALTH_SPEED) * dt;
      thread.health = Math.max(0, thread.health - abradeDmg);
      if (thread.health <= 0) {
        thread.status = 'DETACHED';
        thread.isAbrading = false;
        thread.abradePoint = null;
        snaps.push({ legId, reason: 'abrade', point: contact });
      }
    }
  }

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

      // Elastic bungee smoothly contracts back toward its natural initial length!
      if (thread.restLength > thread.naturalLength) {
        thread.restLength = Math.max(
          thread.naturalLength,
          thread.restLength - thread.retractSpeed * subDt
        );
      }

      const socket = getSocketWorldPos(robot, legId);
      const rx = socket.x - robot.pos.x;
      const ry = socket.y - robot.pos.y;

      const dx = thread.anchor.x - socket.x;
      const dy = thread.anchor.y - socket.y;
      const dist = Math.hypot(dx, dy);

      thread.stretchRatio = dist / Math.max(0.1, thread.naturalLength);

      if (dist > thread.restLength && dist > 1e-4) {
        const ux = dx / dist;
        const uy = dy / dist;

        const stretch = dist - thread.restLength;
        const vSockX = robot.vel.x - robot.omega * ry;
        const vSockY = robot.vel.y + robot.omega * rx;
        const stretchRate = -(vSockX * ux + vSockY * uy);

        // Progressive elastic bungee force with smooth ceiling so long stretches slingshot cleanly without exploding
        const elasticPull = (thread.springK * stretch) / (1 + stretch * 0.085);
        let tension = elasticPull + thread.springDamping * stretchRate;
        tension = Math.min(PHYSICS.MAX_ELASTIC_FORCE, tension);

        if (tension > 0) {
          const tfx = tension * ux;
          const tfy = tension * uy;
          fx += tfx;
          fy += tfy;
          torque += rx * tfy - ry * tfx;
        }

        // Dynamic stretch & stretch-cycle fatigue (ONLY when actively stretching outward after initial contraction!)
        if (tickRopeWear && thread.restLength <= thread.naturalLength + 0.08) {
          const overNatural = Math.max(0, dist - thread.naturalLength);
          const excessFrac = overNatural / Math.max(0.5, thread.naturalLength);

          // Extreme dynamic over-stretch snaps the rope immediately
          if (excessFrac > maxExcessRatio * 1.12) {
            thread.health = 0;
          } else if (overNatural > 0.52 && stretchRate > 0.45) {
            const strain =
              Math.pow(excessFrac, 1.35) *
              stretchRate *
              PHYSICS.DYNAMIC_STRETCH_FATIGUE *
              fatigueMult *
              subDt;
            thread.health = Math.max(0, thread.health - strain);
            thread.inStretchCycle = true;
            thread.peakCycleStretch = Math.max(thread.peakCycleStretch, excessFrac);
          } else if (thread.inStretchCycle && (stretchRate < -0.35 || overNatural < 0.35)) {
            // Rebounded from a stretch peak -> apply stretch-cycle fatigue proportional to peak excursion!
            if (thread.peakCycleStretch > 0.28) {
              const cycleWear = Math.min(
                18,
                (thread.peakCycleStretch - 0.2) * PHYSICS.STRETCH_CYCLE_PENALTY * fatigueMult
              );
              thread.health = Math.max(0, thread.health - cycleWear);
            }
            thread.inStretchCycle = false;
            thread.peakCycleStretch = 0;
          }

          if (thread.health <= 0) {
            thread.status = 'DETACHED';
            thread.isAbrading = false;
            thread.abradePoint = null;
            snaps.push({
              legId,
              reason: 'stretch',
              point: {
                x: (socket.x + thread.anchor.x) * 0.5,
                y: (socket.y + thread.anchor.y) * 0.5,
              },
            });
          }
        }
      } else if (thread.inStretchCycle && dist <= thread.naturalLength + 0.15) {
        if (tickRopeWear && thread.peakCycleStretch > 0.32) {
          const cycleWear = Math.min(
            14,
            (thread.peakCycleStretch - 0.22) * PHYSICS.STRETCH_CYCLE_PENALTY * fatigueMult
          );
          thread.health = Math.max(0, thread.health - cycleWear);
          if (thread.health <= 0) {
            thread.status = 'DETACHED';
            snaps.push({
              legId,
              reason: 'stretch',
              point: {
                x: (socket.x + thread.anchor.x) * 0.5,
                y: (socket.y + thread.anchor.y) * 0.5,
              },
            });
          }
        }
        thread.inStretchCycle = false;
        thread.peakCycleStretch = 0;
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
            if (
              !bestRockEvent ||
              damage > bestRockEvent.damage ||
              impactSpeed > bestRockEvent.impactSpeed
            ) {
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
