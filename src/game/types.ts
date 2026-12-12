export interface Vec2 {
  x: number;
  y: number;
}

export type LegId = 'L' | 'R';

export type DifficultyId = 'easy' | 'normal' | 'hard';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  subtitle: string;
  /** Multiplier applied to non-linear rope TTL lifespan */
  ttlMult: number;
  fuelBurnRate: number;
  bottlesPerChunk: number;
}

export type PlayPhase =
  | 'TITLE'
  | 'TWO_LEGS'
  | 'SWINGING'
  | 'SHOOTING'
  | 'GAME_OVER';

export interface FuelBottle {
  id: number;
  x: number;
  y: number;
  radius: number;
  amount: number;
  collected: boolean;
  phase: number;
}

export interface RockSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Outward unit normal pointing into the open chimney space */
  nx: number;
  ny: number;
  /** Whether this segment is near a sharp protruding vertex */
  isSpikeEdge: boolean;
}

export interface SpikeTip {
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  sharpness: number;
  radius: number;
}

export interface RockChunk {
  id: number;
  yStart: number;
  yEnd: number;
  leftPoints: Vec2[];
  rightPoints: Vec2[];
  islands: Vec2[][];
  segments: RockSegment[];
  spikeTips: SpikeTip[];
  bottles: FuelBottle[];
  biomeIndex: number;
}

export interface ThreadState {
  id: LegId;
  status: 'ATTACHED' | 'DETACHED' | 'SHOOTING';
  /** World anchor on rock when attached or target when shooting */
  anchor: Vec2;
  /** Surface normal at anchor for splat orientation */
  anchorNormal: Vec2;
  /** Current animated tip position when shooting */
  tipPos: Vec2;
  /** Natural elastic rest length */
  restLength: number;
  /** Target rest length after initial upward retraction */
  targetRestLength: number;
  /** Per-thread spring stiffness (shorter = firmer, longer = stretchier) */
  springK: number;
  /** Per-thread spring damping */
  springDamping: number;
  /** Per-thread upward retraction speed */
  retractSpeed: number;
  /** Visual tube thickness scale */
  thicknessScale: number;
  /** Remaining rope lifespan in seconds (always ticks down; faster when rubbing rock!) */
  ttl: number;
  /** Starting TTL when attached */
  maxTtl: number;
  /** True when rope is currently rubbing against a rock obstacle in its middle */
  isAbrading: boolean;
  /** World point where rope is rubbing against rock (for sparks) */
  abradePoint: Vec2 | null;
  /** Elapsed time since shooting started */
  shootProgress: number;
  /** Whether this shot will attach or crack instantly (too long / open air) */
  willSnapInstantly: boolean;
  /** Predicted TTL for this shot */
  pendingTtl: number;
  /** Current stretch ratio (>1 when taut & stretched) */
  stretchRatio: number;
}

export interface RobotState {
  pos: Vec2;
  vel: Vec2;
  angle: number;
  omega: number;
  radius: number;
  halfW: number;
  halfH: number;
  hull: number;
  maxHull: number;
  fuel: number;
  maxFuel: number;
  invulnTimer: number;
  winceTimer: number;
  blinkTimer: number;
  blinkDuration: number;
  eyeLook: Vec2;
}

export interface AimPreview {
  /** World point of crosshair */
  crosshair: Vec2;
  /** Origin socket on robot for active leg */
  origin: Vec2;
  /** Whether a rock surface was hit within HARD_SNAP_LENGTH */
  hasValidHit: boolean;
  /** True if target is beyond max safe length (or empty void) and will crack instantly */
  willSnapInstantly: boolean;
  /** Predicted rope lifespan in seconds (0 if instant crack) */
  predictedTtl: number;
  /** Exact world point where thread will hit (or snap point) */
  hitPoint: Vec2;
  hitNormal: Vec2;
  distance: number;
}

export interface CollisionEvent {
  type: 'rock';
  point: Vec2;
  normal: Vec2;
  impactSpeed: number;
  damage: number;
}

export interface RopeSnapEvent {
  legId: LegId;
  reason: 'ttl' | 'abrade';
  point: Vec2;
}

export interface PhysicsStepResult {
  collisions: CollisionEvent[];
  snaps: RopeSnapEvent[];
}
