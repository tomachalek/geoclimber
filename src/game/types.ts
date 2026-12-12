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
  ropeChoices: number;
  minRopeLen: number;
  maxRopeLen: number;
  fuelBurnRate: number;
  bottlesPerChunk: number;
  /** Seconds before a merged/spliced rope deteriorates and snaps */
  mergedRopeLife: number;
}

export type PlayPhase =
  | 'TITLE'
  | 'SELECT_ROPE'
  | 'TWO_LEGS'
  | 'SWINGING'
  | 'SHOOTING'
  | 'ONE_LEG_FREE'
  | 'GAME_OVER';

export interface RopeOption {
  id: number;
  length: number;
  /** Spring stiffness (short = firm power winch, long = stretchy bungee) */
  springK: number;
  springDamping: number;
  /** Upward reel-in factor (lower = stronger pull-up) */
  retractFactor: number;
  retractSpeed: number;
  /** Visual tube thickness multiplier */
  thicknessScale: number;
  /** Pull-power tier 1 (flex/long) .. 3 (strong/short) */
  pullTier: 1 | 2 | 3;
}

/** A detached rope travelling through the air like an arrow when shot beyond the circle */
export interface FlyingRopeArrow {
  id: number;
  origin: Vec2;
  pos: Vec2;
  dir: Vec2;
  speed: number;
  spoolLength: number;
  thicknessScale: number;
  traveled: number;
  maxDist: number;
  /** Pre-computed rock hit point along trajectory (null if flying into void) */
  hitPoint: Vec2 | null;
  hitNormal: Vec2;
  hitDist: number;
}

/** A rope stuck to a rock surface and dangling downward, catchable at any point along its length */
export interface HangingRope {
  id: number;
  anchor: Vec2;
  anchorNormal: Vec2;
  length: number;
  thicknessScale: number;
  /** Pendulum angle from straight down (0 = vertical down, + = right) */
  angle: number;
  omega: number;
  /** 0..1 unfurl animation right after arrow sticks */
  unspoolProgress: number;
}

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
  /** Whether this segment is near a sharp protruding spike tip */
  isSpikeEdge: boolean;
}

export interface SpikeTip {
  x: number;
  y: number;
  /** Unit vector pointing in the direction the spike juts into the shaft */
  dirX: number;
  dirY: number;
  /** Sharpness score 0..1 */
  sharpness: number;
  /** Radius for collision tip check */
  radius: number;
}

export interface RockChunk {
  id: number;
  yStart: number;
  yEnd: number;
  leftPoints: Vec2[];
  rightPoints: Vec2[];
  /** Optional floating/central spiky rock island */
  islands: Vec2[][];
  segments: RockSegment[];
  spikeTips: SpikeTip[];
  bottles: FuelBottle[];
  biomeIndex: number;
}

export interface ThreadState {
  id: LegId;
  status: 'ATTACHED' | 'DETACHED' | 'SHOOTING' | 'MISS_RETRACT';
  /** World anchor on rock when attached or target when shooting */
  anchor: Vec2;
  /** Surface normal at anchor for splat orientation */
  anchorNormal: Vec2;
  /** Current animated tip position when shooting/retracting */
  tipPos: Vec2;
  /** Natural elastic rest length */
  restLength: number;
  /** Target rest length after initial gentle retraction */
  targetRestLength: number;
  /** Per-thread spring stiffness (depends on spool length) */
  springK: number;
  /** Per-thread spring damping */
  springDamping: number;
  /** Per-thread upward retraction speed */
  retractSpeed: number;
  /** Visual tube thickness scale (thicker for short high-tension spools) */
  thicknessScale: number;
  /** Rope health from obstacle abrasion (1.0 fresh -> 0.0 snaps) */
  integrity: number;
  /** True when rope is currently rubbing against an obstacle */
  isAbrading: boolean;
  /** World point where rope is rubbing against rock (for sparks) */
  abradePoint: Vec2 | null;
  /** True when this rope was spliced/merged onto the other rope */
  isMerged: boolean;
  /** Remaining seconds before a merged rope dissolves */
  mergeTimer: number;
  /** Starting seconds for this merged rope */
  mergeMaxTime: number;
  /** Elapsed time since shooting started */
  shootProgress: number;
  /** Target hit kind for this direct shot */
  shootHitKind: 'rock' | 'rope' | 'hanging_rope' | 'miss';
  /** ID of target hanging rope when catching/merging one */
  targetHangingRopeId: number | null;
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
  /** Local-space look direction for eyes (-1..1) */
  eyeLook: Vec2;
}

export type AimHitKind =
  | 'rock'
  | 'rope'
  | 'hanging_rope'
  | 'arrow_rock'
  | 'arrow_miss';

export interface AimPreview {
  /** World point of crosshair */
  crosshair: Vec2;
  /** Origin socket on robot for active leg */
  origin: Vec2;
  /** Current selected rope length limit (radius of direct circle) */
  maxLength: number;
  /** Whether the shot will stick/merge (inside circle OR arrow hitting distant rock) */
  hasValidHit: boolean;
  /** What the shot will do */
  hitKind: AimHitKind;
  /** ID of hanging rope if hitKind === 'hanging_rope' */
  hangingRopeId: number | null;
  /** Exact world point where thread/arrow will hit */
  hitPoint: Vec2;
  hitNormal: Vec2;
  /** End point of the direct circle along aim ray */
  rayEnd: Vec2;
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
  reason: 'abrade' | 'decay';
  point: Vec2;
}

export interface PhysicsStepResult {
  collisions: CollisionEvent[];
  snaps: RopeSnapEvent[];
}
