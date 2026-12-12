export interface Vec2 {
  x: number;
  y: number;
}

export type LegId = 'L' | 'R';

export type DifficultyId = 'rookie' | 'easy' | 'normal' | 'hard';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  subtitle: string;
  /** Target surface altitude (meters) where the scientific tent & scientist await */
  targetHeight: number;
  /** Max stretch excess ratio ((dist - naturalLen) / naturalLen) before instant snap */
  maxExcessRatio: number;
  /** Multiplier on dynamic stretch-cycle & winch strain fatigue damage */
  fatigueMult: number;
  /** Multiplier on hull wall-impact damage */
  wallDamageMult: number;
  /** Base battery drain per second when running the winch motor */
  batteryBurnRate: number;
  /** Battery powerups spawned per vertical chunk */
  batteriesPerChunk: number;
  /** Base upward speed (meters/sec) of rising magma filling the borehole */
  lavaRiseSpeed: number;
}

export type PlayPhase =
  | 'TITLE'
  | 'TWO_LEGS'
  | 'SWINGING'
  | 'SHOOTING'
  | 'VICTORY'
  | 'GAME_OVER';

export interface BatteryCell {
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

export type StrataLayer = 'bedrock' | 'sediment' | 'gravel' | 'soil';

export interface FossilProp {
  kind: 'dino_skeleton' | 'dino_skull' | 'ammonite' | 'pebble_cluster' | 'crystal_vein' | 'root_cluster';
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipX: boolean;
}

export interface SurfaceCampInfo {
  y: number;
  centerX: number;
  holeHalfWidth: number;
  tentHalfWidth: number;
  tentPeakY: number;
  scientistX: number;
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
  batteries: BatteryCell[];
  fossils: FossilProp[];
  biomeIndex: number;
  isSurfaceChunk: boolean;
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
  /** Current elastic rest length (smoothly contracts toward naturalLength on attach!) */
  restLength: number;
  /** The rope's true natural unstretched length for this turn (what it snaps back to!) */
  naturalLength: number;
  /** Per-thread spring stiffness */
  springK: number;
  /** Per-thread spring damping */
  springDamping: number;
  /** Contraction speed from attach distance back to naturalLength */
  retractSpeed: number;
  /** Visual tube thickness scale */
  thicknessScale: number;
  /** Rope health 0..100 (damaged by initial launch stretch, dynamic stretches, and rock rubbing — NO time decay!) */
  health: number;
  /** Peak stretch seen during current stretch excursion (used for stretch-cycle fatigue) */
  peakCycleStretch: number;
  /** True when currently in an outward over-stretch excursion */
  inStretchCycle: boolean;
  /** True when rope is currently rubbing against a rock obstacle in its middle */
  isAbrading: boolean;
  /** World point where rope is rubbing against rock (for sparks) */
  abradePoint: Vec2 | null;
  /** Elapsed time since shooting started */
  shootProgress: number;
  /** Whether this shot exceeds stretch limit and cracks instantly */
  willSnapInstantly: boolean;
  /** Natural length assigned to the shot in flight */
  pendingNaturalLength: number;
  /** Current stretch ratio (dist / naturalLength) */
  stretchRatio: number;
  /** Current winch motor load ratio (0..1) for visual/audio strain feedback */
  winchLoad: number;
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
  battery: number;
  maxBattery: number;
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
  /** Random natural unstretched length of the next rope for this turn */
  naturalLength: number;
  /** Whether a rock surface was hit and survives initial stretch */
  hasValidHit: boolean;
  /** True if stretch exceeds break limit (or open void) -> cracks instantly */
  willSnapInstantly: boolean;
  /** Predicted remaining rope health (0..100) right after stretching to attach */
  predictedHealth: number;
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
  reason: 'stretch' | 'abrade' | 'lava';
  point: Vec2;
}

export interface LavaStepResult {
  lavaY: number;
  touchingLava: boolean;
  submersion: number;
  hullDamage: number;
  burnedSnaps: RopeSnapEvent[];
}

export interface PhysicsStepResult {
  collisions: CollisionEvent[];
  snaps: RopeSnapEvent[];
}
