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

  // Random natural rope length range dealt each turn (bungee snaps back to this length!)
  ROPE_MIN_NATURAL_LEN: 2.3,
  ROPE_MAX_NATURAL_LEN: 4.9,
  /** Absolute hard ray cap for open space / extreme stretches */
  ROPE_ABSOLUTE_MAX_DIST: 14.5,

  // Elastic bungee physics
  MIN_REST_LENGTH: 1.25,
  SPRING_K: 42.0,
  SPRING_DAMPING: 5.8,
  /** Soft cap on bungee pull force so huge stretches slingshot cleanly without exploding */
  MAX_ELASTIC_FORCE: 74.0,
  /** Speed at which restLength contracts from attachDist down to naturalLength */
  BUNGEE_CONTRACT_SPEED: 7.5,

  // Stretch-based & obstacle-based rope health degradation (0..100, NO time decay!)
  ROPE_MAX_HEALTH: 100,
  /** Non-linear exponent for initial stretch damage on launch */
  STRETCH_DAMAGE_EXPONENT: 1.65,
  /** Dynamic stretch fatigue while actively stretching outward past natural length */
  DYNAMIC_STRETCH_FATIGUE: 15.4,
  /** Discrete wear per heavy stretch-bounce cycle */
  STRETCH_CYCLE_PENALTY: 8.4,
  /** Health lost per second when middle of rope rubs against rock */
  ROPE_ABRADE_HEALTH_BASE: 10.5,
  ROPE_ABRADE_HEALTH_SPEED: 2.94,

  // Body damping
  LINEAR_DRAG: 0.2,
  ANGULAR_DRAG: 1.35,
  UPRIGHT_TORQUE: 1.8,

  // Battery-powered electric winch motor (shortens attached ropes physically!)
  MAX_BATTERY: 100,
  BATTERY_CELL_AMOUNT: 45,
  BATTERY_CELL_RADIUS: 0.42,
  /** Minimum rope natural length the winch can reel down to */
  WINCH_MIN_LENGTH: 1.05,
  /** Free-running winch spooling speed (units/sec at zero load) */
  WINCH_MAX_SPEED: 2.9,
  /** Motor tension ceiling where the DC winch strains/slows down (e.g. near 180-deg tug-of-war!) */
  WINCH_STALL_TENSION: 56.0,
  /** Rope durability wear per second from winching at low load */
  WINCH_BASE_ROPE_WEAR: 3.15,
  /** Extra rope durability wear per second under heavy motor stall tension */
  WINCH_STRAIN_ROPE_WEAR: 18.2,

  // Shooting timing
  SHOOT_DURATION: 0.08,

  // Collisions & Continuous Hull Damage Meter (0..100%)
  ROCK_RESTITUTION: 0.34,
  ROCK_FRICTION: 0.82,
  WALL_DAMAGE_MIN_SPEED: 2.6,
  WALL_DAMAGE_SCALE: 3.08,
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
    subtitle: '70m climb • durable elastic',
    targetHeight: 70,
    maxExcessRatio: 2.79,
    fatigueMult: 0.72,
    batteryBurnRate: 18,
    batteriesPerChunk: 2,
  },
  normal: {
    id: 'normal',
    label: 'GEOLOGIST',
    subtitle: '95m climb • balanced',
    targetHeight: 95,
    maxExcessRatio: 2.29,
    fatigueMult: 1.0,
    batteryBurnRate: 24,
    batteriesPerChunk: 2,
  },
  hard: {
    id: 'hard',
    label: 'ABYSSAL',
    subtitle: '125m climb • brittle elastic',
    targetHeight: 125,
    maxExcessRatio: 1.86,
    fatigueMult: 1.35,
    batteryBurnRate: 31,
    batteriesPerChunk: 1,
  },
};

export const COLORS = {
  /** Vivid pink/magenta emphasizes the currently active leg! */
  ACTIVE_LEG: 0xff4db8,
  ACTIVE_LEG_BRIGHT: 0xff85d0,
  /** Calm cyan/ice-blue for the anchored support leg */
  SUPPORT_LEG: 0x38bdf8,
  /** Electric cyan-gold for active winch spooling */
  WINCH_GLOW: 0x38f8c4,
  /** Amber warning when rope health is below 50% or abrading */
  WARN_ROPE: 0xfbbf24,
  /** Critical crimson when rope health is critical or instant crack */
  DANGER_ROPE: 0xf43f5e,
  /** Battery power cell glow */
  BATTERY_GLOW: 0x22d3ee,
  BATTERY_CORE: 0x34d399,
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
