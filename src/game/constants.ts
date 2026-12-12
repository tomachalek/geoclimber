import type { DifficultyConfig, DifficultyId } from './types';

export const PHYSICS = {
  FIXED_DT: 1 / 60,
  SUBSTEPS: 8,
  GRAVITY: -21.5,

  // Robot physical properties
  ROBOT_MASS: 1.0,
  ROBOT_INERTIA: 0.24,
  ROBOT_RADIUS: 0.56,
  ROBOT_HALF_W: 0.52,
  ROBOT_HALF_H: 0.46,
  SOCKET_L: { x: -0.52, y: 0.16 },
  SOCKET_R: { x: 0.52, y: 0.16 },

  // Non-linear rope length & lifespan (TTL) tuning
  /** Distance below which you get full generous planning TTL */
  ROPE_SHORT_DIST: 2.0,
  /** Beyond this distance, the rope cracks instantly! */
  ROPE_HARD_SNAP_DIST: 12.5,
  /** Base max TTL at shortest distance (seconds, before difficulty multiplier) */
  ROPE_MAX_TTL: 30.0,
  /** Non-linear drop-off exponent (>2 makes long "cheat" shots collapse rapidly) */
  ROPE_TTL_EXPONENT: 2.35,
  /** Minimum viable TTL — below this, cracks immediately */
  ROPE_MIN_VIABLE_TTL: 0.2,

  // Elastic thread properties
  MIN_REST_LENGTH: 1.25,
  SPRING_K: 56.0,
  SPRING_DAMPING: 5.4,
  MAX_STRETCH_MULT: 1.5,
  RETRACT_FACTOR: 0.78,
  RETRACT_SPEED: 4.0,

  // Rope abrasion acceleration (extra TTL seconds lost per second while rubbing rock!)
  ROPE_ABRADE_EXTRA_TTL_BASE: 2.4,
  ROPE_ABRADE_EXTRA_TTL_SPEED: 0.45,

  // Body damping & rope-swing pumping
  LINEAR_DRAG: 0.2,
  ANGULAR_DRAG: 1.35,
  UPRIGHT_TORQUE: 1.8,
  SWING_THRUST: 20.5,
  SWING_TWO_ROPE_MULT: 2.35,
  SWING_MAX_SPEED: 14.5,

  // Thruster fuel system
  MAX_FUEL: 100,
  FUEL_BOTTLE_AMOUNT: 45,
  FUEL_BOTTLE_RADIUS: 0.42,

  // Shooting timing
  SHOOT_DURATION: 0.08,

  // Collisions & Continuous Hull Damage Meter (0..100%)
  ROCK_RESTITUTION: 0.34,
  ROCK_FRICTION: 0.82,
  WALL_DAMAGE_MIN_SPEED: 2.6,
  WALL_DAMAGE_SCALE: 4.4,
  DAMAGE_COOLDOWN: 0.24,
  MAX_HULL: 100,

  // World dimensions
  SHAFT_BASE_HALF_WIDTH: 5.6,
  CHUNK_HEIGHT: 18,
  ABYSS_DROP_LIMIT: 11.5,
} as const;

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'CADET',
    subtitle: 'Longer rope TTL • steady fuel',
    ttlMult: 1.3,
    fuelBurnRate: 22,
    bottlesPerChunk: 2,
  },
  normal: {
    id: 'normal',
    label: 'GEOLOGIST',
    subtitle: 'Balanced TTL • standard fuel',
    ttlMult: 1.0,
    fuelBurnRate: 29,
    bottlesPerChunk: 2,
  },
  hard: {
    id: 'hard',
    label: 'ABYSSAL',
    subtitle: 'Short rope TTL • scarce fuel',
    ttlMult: 0.75,
    fuelBurnRate: 36,
    bottlesPerChunk: 1,
  },
};

export const COLORS = {
  /** Vivid pink/magenta emphasizes the currently active leg! */
  ACTIVE_LEG: 0xff4db8,
  ACTIVE_LEG_BRIGHT: 0xff85d0,
  /** Calm cyan/ice-blue for the anchored support leg */
  SUPPORT_LEG: 0x38bdf8,
  /** Amber warning when rope TTL is running low or abrading */
  WARN_ROPE: 0xfbbf24,
  /** Critical crimson when rope is about to snap / instant crack */
  DANGER_ROPE: 0xf43f5e,
  /** Safe long-TTL green-cyan tint */
  SAFE_ROPE: 0x34d399,
  /** Fuel bottle emerald-lime glow */
  FUEL_GLOW: 0x22d3ee,
  FUEL_LIQUID: 0x34d399,
  /** Bioluminescent biological sample inside robot's bottom flask */
  BIO_SAMPLE: 0x4ade80,
  ROBOT_BODY: 0xeaf1fa,
  ROBOT_TRIM: 0x334155,
  ROBOT_VISOR: 0x0b1220,
} as const;

export interface BiomePalette {
  name: string;
  rockPrimary: number;
  rockAccent: number;
  backWall: number;
  fog: number;
  ambient: number;
  keyLight: number;
  rimLight: number;
}

export const BIOMES: BiomePalette[] = [
  {
    name: 'Basalt Fissure',
    rockPrimary: 0x3b4458,
    rockAccent: 0x2a3142,
    backWall: 0x131824,
    fog: 0x0d111a,
    ambient: 0x5c6f94,
    keyLight: 0xfff1dc,
    rimLight: 0x38bdf8,
  },
  {
    name: 'Ochre Faultline',
    rockPrimary: 0x6b4b3e,
    rockAccent: 0x4b332b,
    backWall: 0x201514,
    fog: 0x160f10,
    ambient: 0x8d6c5d,
    keyLight: 0xffe4c4,
    rimLight: 0xfb923c,
  },
  {
    name: 'Amethyst Geode',
    rockPrimary: 0x4f3d6e,
    rockAccent: 0x34274c,
    backWall: 0x171126,
    fog: 0x100c1c,
    ambient: 0x7e6aa8,
    keyLight: 0xf3e8ff,
    rimLight: 0xc084fc,
  },
  {
    name: 'Verdant Vent',
    rockPrimary: 0x2f5452,
    rockAccent: 0x1f3a3b,
    backWall: 0x0f1f21,
    fog: 0x0a1518,
    ambient: 0x568b86,
    keyLight: 0xe6fff9,
    rimLight: 0x34d399,
  },
];
