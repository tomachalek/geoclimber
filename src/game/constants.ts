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
  ABYSS_DROP_LIMIT: 14.5,

  // Rising volcanic magma filling the borehole
  LAVA_START_Y: -9.5,
  /** Smooth ramp-up grace time (seconds) at start of run before full rise speed */
  LAVA_GRACE_SECONDS: 4.5,
  /** Above this vertical lead, lava gently speeds up so players can't idle forever */
  LAVA_CATCHUP_GAP: 22.0,
  LAVA_MAX_CATCHUP_MULT: 1.45,
  /** Lava stops just below the surface borehole rim so it never floods the tent */
  LAVA_SURFACE_MARGIN: 1.35,
  /** Hull damage per second when grazing the lava surface */
  LAVA_SURFACE_DPS: 52.0,
  /** Hull damage per second when deeply submerged in magma */
  LAVA_DEEP_DPS: 115.0,
  /** Rope health burned per second when its anchor is submerged in lava */
  LAVA_ROPE_BURN_DPS: 42.0,
} as const;

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  rookie: {
    id: 'rookie',
    label: 'ROOKIE',
    subtitle: '50m • gentle • slow lava',
    targetHeight: 50,
    maxExcessRatio: 3.45,
    fatigueMult: 0.45,
    wallDamageMult: 0.58,
    batteryBurnRate: 13,
    batteriesPerChunk: 3,
    lavaRiseSpeed: 0.28,
  },
  easy: {
    id: 'easy',
    label: 'CADET',
    subtitle: '70m • durable • steady lava',
    targetHeight: 70,
    maxExcessRatio: 2.79,
    fatigueMult: 0.72,
    wallDamageMult: 1.0,
    batteryBurnRate: 18,
    batteriesPerChunk: 2,
    lavaRiseSpeed: 0.38,
  },
  normal: {
    id: 'normal',
    label: 'GEOLOGIST',
    subtitle: '95m • balanced • rising lava',
    targetHeight: 95,
    maxExcessRatio: 2.29,
    fatigueMult: 1.0,
    wallDamageMult: 1.0,
    batteryBurnRate: 24,
    batteriesPerChunk: 2,
    lavaRiseSpeed: 0.48,
  },
  hard: {
    id: 'hard',
    label: 'ABYSSAL',
    subtitle: '125m • brittle • fast lava',
    targetHeight: 125,
    maxExcessRatio: 1.86,
    fatigueMult: 1.35,
    wallDamageMult: 1.0,
    batteryBurnRate: 31,
    batteriesPerChunk: 1,
    lavaRiseSpeed: 0.62,
  },
};

export const COLORS = {
  /** Left hand / rope: vibrant Sky Blue */
  LEFT_LEG: 0x38bdf8,
  LEFT_LEG_BRIGHT: 0x7dd3fc,
  /** Right hand / rope: vibrant Emerald Green */
  RIGHT_LEG: 0x22d37a,
  RIGHT_LEG_BRIGHT: 0x6ee7a8,
  /** Electric gold-white for active winch spooling */
  WINCH_GLOW: 0xfef08a,
  /** Amber warning when rope health is low or abrading */
  WARN_ROPE: 0xfbbf24,
  /** Critical crimson when rope health is critical or instant crack */
  DANGER_ROPE: 0xf43f5e,
  /** Battery power cell amber-gold glow (distinct from green right rope!) */
  BATTERY_GLOW: 0xfde047,
  BATTERY_CORE: 0xf59e0b,
  /** Bioluminescent biological sample inside robot's bottom flask */
  BIO_SAMPLE: 0x4ade80,
  /** Molten volcanic lava palette */
  LAVA_CORE: 0xff5a1f,
  LAVA_BRIGHT: 0xffd166,
  LAVA_DARK: 0x3b0a04,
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
