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
  // Local shoulder mount offsets on the robot box
  SOCKET_L: { x: -0.52, y: 0.16 },
  SOCKET_R: { x: 0.52, y: 0.16 },

  // Elastic thread properties ("Elastor" bungee feel)
  MAX_THREAD_LENGTH: 7.8,
  MIN_REST_LENGTH: 1.25,
  SPRING_K: 56.0,
  SPRING_DAMPING: 5.4,
  /** Soft max stretch clamp so thread never explodes visually */
  MAX_STRETCH_MULT: 1.5,
  /** Gentle upward pull-in factor when a new thread attaches */
  RETRACT_FACTOR: 0.78,
  RETRACT_SPEED: 4.0,

  // Body damping & rope-swing pumping
  LINEAR_DRAG: 0.2,
  ANGULAR_DRAG: 1.35,
  /** Gentle self-righting torque when both legs attached or swinging calmly */
  UPRIGHT_TORQUE: 1.8,
  /** Tangential pendulum pump thrust when player actively swings on rope */
  SWING_THRUST: 20.5,
  /** Stronger horizontal sway thrust when fighting two taut ropes */
  SWING_TWO_ROPE_MULT: 2.35,
  /** Soft tangential speed cap where pump thrust tapers off */
  SWING_MAX_SPEED: 14.5,

  // Thruster fuel system
  MAX_FUEL: 100,
  FUEL_BOTTLE_AMOUNT: 45,
  FUEL_BOTTLE_RADIUS: 0.42,

  // Shooting timing
  SHOOT_DURATION: 0.085,
  MISS_RETRACT_DURATION: 0.16,

  // Collisions & Continuous Hull Damage Meter (0..100%)
  ROCK_RESTITUTION: 0.34,
  ROCK_FRICTION: 0.82,
  /** Impact speed above which hitting any rock wall deals speed-scaled hull damage */
  WALL_DAMAGE_MIN_SPEED: 2.6,
  /** Damage points per unit of speed above threshold */
  WALL_DAMAGE_SCALE: 4.4,
  /** Brief cooldown between damage ticks so scraping doesn't drain instantly */
  DAMAGE_COOLDOWN: 0.24,
  MAX_HULL: 100,

  // Rope abrasion against rock obstacles
  ROPE_ABRADE_BASE_RATE: 0.24,
  ROPE_ABRADE_SPEED_RATE: 0.042,

  // World dimensions
  SHAFT_BASE_HALF_WIDTH: 5.6,
  CHUNK_HEIGHT: 18,
  ABYSS_DROP_LIMIT: 11.5,
} as const;

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'CADET',
    subtitle: '4 spools • 7s merge',
    ropeChoices: 4,
    minRopeLen: 4.2,
    maxRopeLen: 8.4,
    fuelBurnRate: 22,
    bottlesPerChunk: 2,
    mergedRopeLife: 7.0,
  },
  normal: {
    id: 'normal',
    label: 'GEOLOGIST',
    subtitle: '3 spools • 5s merge',
    ropeChoices: 3,
    minRopeLen: 3.3,
    maxRopeLen: 8.0,
    fuelBurnRate: 29,
    bottlesPerChunk: 2,
    mergedRopeLife: 5.0,
  },
  hard: {
    id: 'hard',
    label: 'ABYSSAL',
    subtitle: '2 spools • 3.5s merge',
    ropeChoices: 2,
    minRopeLen: 2.7,
    maxRopeLen: 7.5,
    fuelBurnRate: 36,
    bottlesPerChunk: 1,
    mergedRopeLife: 3.5,
  },
};

export const COLORS = {
  /** Vivid pink/magenta emphasizes the currently active leg! */
  ACTIVE_LEG: 0xff4db8,
  ACTIVE_LEG_BRIGHT: 0xff85d0,
  /** Calm cyan/ice-blue for the anchored support leg */
  SUPPORT_LEG: 0x38bdf8,
  /** Golden-amber for a spliced/merged deteriorating tether */
  MERGED_ROPE: 0xfbbf24,
  /** Warning crimson when a rope is fraying or almost snapped */
  DANGER_ROPE: 0xf43f5e,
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
