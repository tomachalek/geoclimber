import { SoundEngine } from './audio';
import { COLORS, DIFFICULTIES, PHYSICS } from './constants';
import {
  collectBatteryCells,
  computeAimPreview,
  computeInitialStretchDamage,
  computeRopeMaterial,
  findNearestUpwardRockDistance,
  getSocketWorldPos,
  raycastRock,
  stepLava,
  stepPhysics,
} from './physics';
import { GameRenderer } from './renderer';
import type {
  AimPreview,
  DifficultyConfig,
  DifficultyId,
  LegId,
  PlayPhase,
  RobotState,
  ThreadState,
  Vec2,
} from './types';
import { getStrataLabel, WorldGenerator } from './worldGen';

const BEST_STORAGE_KEY = 'geoclimber_best_height_v1';
const DIFF_STORAGE_KEY = 'geoclimber_difficulty_v1';
// Keys used before the Elastor -> Geoclimber rename; read as a fallback so saved progress carries over.
const LEGACY_BEST_STORAGE_KEY = 'elastor_best_height_v1';
const LEGACY_DIFF_STORAGE_KEY = 'elastor_difficulty_v1';
const TOUCH_AIM_OFFSET_Y = -58;
const RING_CIRCUMFERENCE = 2 * Math.PI * 13; // ~81.68 for r=13 SVG circle

export class GeoclimberGame {
  private readonly renderer: GameRenderer;
  private readonly world = new WorldGenerator();
  private readonly sound = new SoundEngine();

  private difficulty: DifficultyConfig;
  private robot!: RobotState;
  private threads!: Record<LegId, ThreadState>;
  private activeLeg: LegId = 'L';
  private phase: PlayPhase = 'TITLE';

  /** Random natural unstretched length rolled for the current turn's active leg */
  private nextRopeLength = 3.4;

  private maxHeight = 0;
  private bestHeight = 0;
  private newBestCelebrated = false;
  private nextMilestone = 25;
  private stepsCompleted = 0;
  private lastStrataLabel = '';
  private runElapsed = 0;
  private lavaY: number = PHYSICS.LAVA_START_Y;
  private lavaSizzleCooldown = 0;
  private lavaCloseWarned = false;
  private victoryCardDelay = 0;
  private victoryConfettiCooldown = 0;

  // Pointer, mouse-chording, multi-touch zoom & swing-pump tracking
  private pointerScreen: Vec2 = { x: window.innerWidth * 0.35, y: window.innerHeight * 0.35 };
  private pointerInitialized = false;
  private activeTouchId: number | null = null;
  private lmbHeld = false;
  private isPointerTouch = false;
  private currentAim: AimPreview | null = null;

  // Tactical zoom (mouse wheel or two-finger pinch/swipe)
  private targetZoom = 1.0;
  private currentZoom = 1.0;
  private readonly activeTouches = new Map<number, Vec2>();
  private lastTwoFingerDist: number | null = null;
  private lastTwoFingerAvgY: number | null = null;

  private rmbHeld = false;
  private keyWinchHeld = false;
  private touchWinchHeld = false;
  private currentWinchActive = false;
  private winchSoundCooldown = 0;
  private emptyBatteryCooldown = 0;

  // Loop timing
  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private elapsedTime = 0;
  private toastTimer = 0;

  // DOM elements
  private readonly canvasContainer: HTMLElement;
  private readonly ropeMeterLeftEl: HTMLElement;
  private readonly ropeMeterRightEl: HTMLElement;
  private readonly ropeArcLeftEl: SVGCircleElement;
  private readonly ropeArcRightEl: SVGCircleElement;
  private readonly ropePctLeftEl: HTMLElement;
  private readonly ropePctRightEl: HTMLElement;
  private readonly aimHealthBadgeEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly heightValEl: HTMLElement;
  private readonly bestValEl: HTMLElement;
  private readonly lavaPillEl: HTMLElement;
  private readonly lavaValEl: HTMLElement;
  private readonly strataPillEl: HTMLElement;
  private readonly turnPillEl: HTMLElement;
  private readonly turnLabelEl: HTMLElement;
  private readonly hullMeterEl: HTMLElement;
  private readonly hullFillEl: HTMLElement;
  private readonly hullPctEl: HTMLElement;
  private readonly batteryMeterEl: HTMLElement;
  private readonly batteryFillEl: HTMLElement;
  private readonly batteryPctEl: HTMLElement;
  private readonly hintBannerEl: HTMLElement;
  private readonly hintTextEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly titleOverlayEl: HTMLElement;
  private readonly victoryOverlayEl: HTMLElement;
  private readonly victoryHeightEl: HTMLElement;
  private readonly victoryHullEl: HTMLElement;
  private readonly victoryTimeEl: HTMLElement;
  private readonly gameoverOverlayEl: HTMLElement;
  private readonly gameoverReasonEl: HTMLElement;
  private readonly finalHeightEl: HTMLElement;
  private readonly finalBestEl: HTMLElement;
  private readonly newBestBadgeEl: HTMLElement;
  private readonly soundOnIcon: HTMLElement;
  private readonly soundOffIcon: HTMLElement;
  private readonly zoomBtnEl: HTMLElement;
  private readonly bottomBarEl: HTMLElement;
  private readonly winchBtn: HTMLElement;
  private readonly diffButtons: HTMLButtonElement[];

  constructor() {
    this.canvasContainer = document.getElementById('canvas-container')!;
    this.ropeMeterLeftEl = document.getElementById('rope-meter-left')!;
    this.ropeMeterRightEl = document.getElementById('rope-meter-right')!;
    this.ropeArcLeftEl = document.getElementById('rope-arc-left') as unknown as SVGCircleElement;
    this.ropeArcRightEl = document.getElementById('rope-arc-right') as unknown as SVGCircleElement;
    this.ropePctLeftEl = document.getElementById('rope-pct-left')!;
    this.ropePctRightEl = document.getElementById('rope-pct-right')!;
    this.aimHealthBadgeEl = document.getElementById('aim-health-badge')!;
    this.hudEl = document.getElementById('hud')!;
    this.heightValEl = document.getElementById('height-value')!;
    this.bestValEl = document.getElementById('best-value')!;
    this.lavaPillEl = document.getElementById('lava-pill')!;
    this.lavaValEl = document.getElementById('lava-value')!;
    this.strataPillEl = document.getElementById('strata-pill')!;
    this.turnPillEl = document.getElementById('turn-pill')!;
    this.turnLabelEl = document.getElementById('turn-label')!;
    this.hullMeterEl = document.getElementById('hull-meter')!;
    this.hullFillEl = document.getElementById('hull-fill')!;
    this.hullPctEl = document.getElementById('hull-pct')!;
    this.batteryMeterEl = document.getElementById('battery-meter')!;
    this.batteryFillEl = document.getElementById('battery-fill')!;
    this.batteryPctEl = document.getElementById('battery-pct')!;
    this.hintBannerEl = document.getElementById('hint-banner')!;
    this.hintTextEl = document.getElementById('hint-text')!;
    this.toastEl = document.getElementById('toast')!;
    this.titleOverlayEl = document.getElementById('title-overlay')!;
    this.victoryOverlayEl = document.getElementById('victory-overlay')!;
    this.victoryHeightEl = document.getElementById('victory-height')!;
    this.victoryHullEl = document.getElementById('victory-hull')!;
    this.victoryTimeEl = document.getElementById('victory-time')!;
    this.gameoverOverlayEl = document.getElementById('gameover-overlay')!;
    this.gameoverReasonEl = document.getElementById('gameover-reason')!;
    this.finalHeightEl = document.getElementById('final-height')!;
    this.finalBestEl = document.getElementById('final-best')!;
    this.newBestBadgeEl = document.getElementById('new-best-badge')!;
    this.soundOnIcon = document.getElementById('sound-on-icon')!;
    this.soundOffIcon = document.getElementById('sound-off-icon')!;
    this.zoomBtnEl = document.getElementById('zoom-btn')!;
    this.bottomBarEl = document.getElementById('bottom-bar')!;
    this.winchBtn = document.getElementById('winch-btn')!;
    this.diffButtons = Array.from(document.querySelectorAll('#difficulty-picker .diff-btn'));

    this.bestHeight = this.loadBestHeight();
    this.difficulty = DIFFICULTIES[this.loadDifficulty()];
    this.syncDifficultyUI();

    this.renderer = new GameRenderer(this.canvasContainer);

    this.bindEvents();
    this.initRun('TITLE');

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private loadBestHeight(): number {
    try {
      const raw = localStorage.getItem(BEST_STORAGE_KEY) ?? localStorage.getItem(LEGACY_BEST_STORAGE_KEY);
      const val = raw ? parseFloat(raw) : 0;
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  private saveBestHeight(val: number): void {
    try {
      localStorage.setItem(BEST_STORAGE_KEY, val.toFixed(1));
    } catch {
      // Ignore storage errors
    }
  }

  private loadDifficulty(): DifficultyId {
    try {
      const raw = localStorage.getItem(DIFF_STORAGE_KEY) ?? localStorage.getItem(LEGACY_DIFF_STORAGE_KEY);
      if (raw === 'rookie' || raw === 'easy' || raw === 'normal' || raw === 'hard') return raw;
    } catch {
      // Ignore storage errors
    }
    return 'normal';
  }

  private setDifficulty(id: DifficultyId): void {
    this.difficulty = DIFFICULTIES[id];
    try {
      localStorage.setItem(DIFF_STORAGE_KEY, id);
    } catch {
      // Ignore storage errors
    }
    this.syncDifficultyUI();
  }

  private syncDifficultyUI(): void {
    for (const btn of this.diffButtons) {
      btn.classList.toggle('selected', btn.dataset.diff === this.difficulty.id);
    }
  }

  private bindEvents(): void {
    const canvas = this.renderer.getDomElement();

    window.addEventListener('resize', () => {
      this.renderer.handleResize();
    });

    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);

    canvas.addEventListener('pointerdown', this.onTouchPointerDown, { passive: false });
    window.addEventListener('pointermove', this.onTouchPointerMove, { passive: false });
    window.addEventListener('pointerup', this.onTouchPointerUp, { passive: false });
    window.addEventListener('pointercancel', this.onTouchPointerCancel, { passive: false });

    canvas.addEventListener('wheel', this.onWheel, { passive: false });

    window.addEventListener('contextmenu', (e) => {
      if (this.phase !== 'TITLE' && this.phase !== 'GAME_OVER') {
        e.preventDefault();
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('blur', () => {
      this.lmbHeld = false;
      this.rmbHeld = false;
      this.keyWinchHeld = false;
      this.touchWinchHeld = false;
      this.activeTouches.clear();
      this.activeTouchId = null;
      this.lastTwoFingerDist = null;
      this.lastTwoFingerAvgY = null;
      this.winchBtn.classList.remove('active');
    });

    const setTouchWinch = (held: boolean) => {
      this.touchWinchHeld = held;
      this.winchBtn.classList.toggle('active', held);
    };
    this.winchBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.sound.unlock();
      this.winchBtn.setPointerCapture(e.pointerId);
      setTouchWinch(true);
    });
    this.winchBtn.addEventListener('pointerup', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setTouchWinch(false);
    });
    this.winchBtn.addEventListener('pointercancel', () => setTouchWinch(false));
    this.winchBtn.addEventListener('lostpointercapture', () => setTouchWinch(false));

    for (const btn of this.diffButtons) {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.diff as DifficultyId | undefined;
        if (diff && DIFFICULTIES[diff]) {
          this.sound.unlock();
          this.sound.playSelectRope();
          this.setDifficulty(diff);
        }
      });
    }

    document.getElementById('play-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TWO_LEGS');
    });

    document.getElementById('retry-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TWO_LEGS');
    });

    document.getElementById('menu-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TITLE');
    });

    document.getElementById('victory-retry-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TWO_LEGS');
    });

    document.getElementById('victory-menu-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TITLE');
    });

    document.getElementById('restart-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TWO_LEGS');
    });

    document.getElementById('mute-btn')!.addEventListener('click', () => {
      const muted = this.sound.toggleMute();
      this.soundOnIcon.classList.toggle('hidden', muted);
      this.soundOffIcon.classList.toggle('hidden', !muted);
    });

    this.zoomBtnEl.addEventListener('click', () => {
      this.setTargetZoom(1.0);
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyW' || e.code === 'ArrowUp') {
        this.keyWinchHeld = true;
      } else if (e.code === 'Space') {
        if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') {
          this.sound.unlock();
          this.initRun('TWO_LEGS');
        } else {
          e.preventDefault();
          this.sound.unlock();
          this.keyWinchHeld = true;
        }
      } else if (e.code === 'Digit0') {
        this.setTargetZoom(1.0);
      } else if (e.code === 'KeyR' && this.phase !== 'TITLE') {
        this.initRun('TWO_LEGS');
      } else if (
        e.code === 'Enter' &&
        (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY')
      ) {
        this.sound.unlock();
        this.initRun('TWO_LEGS');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyW' || e.code === 'ArrowUp' || e.code === 'Space') {
        this.keyWinchHeld = false;
      }
    });
  }

  /** Rolls a random natural rope length for the new turn, guaranteeing at least one rock is reachable without instant crack */
  private rollNextRopeLength(): void {
    const minL = PHYSICS.ROPE_MIN_NATURAL_LEN;
    const maxL = PHYSICS.ROPE_MAX_NATURAL_LEN;
    let rolled = minL + Math.random() * (maxL - minL);

    const chunks = this.world.getAllActiveChunks();
    const origin = getSocketWorldPos(this.robot, this.activeLeg);
    const nearestRock = findNearestUpwardRockDistance(origin, chunks, 11.5);
    const minNeededNatural = nearestRock / (1 + this.difficulty.maxExcessRatio * 0.72);
    if (rolled < minNeededNatural) {
      rolled = Math.min(maxL, minNeededNatural + Math.random() * 0.6);
    }

    this.nextRopeLength = Math.round(rolled * 10) / 10;
  }

  private initRun(targetPhase: 'TITLE' | 'TWO_LEGS'): void {
    this.world.reset(Date.now(), this.difficulty.batteriesPerChunk, this.difficulty.targetHeight);
    this.renderer.clearChunks();
    this.renderer.setSurfaceCamp(this.world.getSurfaceCamp());

    this.robot = {
      pos: { x: 0, y: 0.25 },
      vel: { x: 0, y: 0 },
      angle: 0,
      omega: 0,
      radius: PHYSICS.ROBOT_RADIUS,
      halfW: PHYSICS.ROBOT_HALF_W,
      halfH: PHYSICS.ROBOT_HALF_H,
      hull: PHYSICS.MAX_HULL,
      maxHull: PHYSICS.MAX_HULL,
      battery: PHYSICS.MAX_BATTERY,
      maxBattery: PHYSICS.MAX_BATTERY,
      invulnTimer: 0,
      winceTimer: 0,
      blinkTimer: 2.2,
      blinkDuration: 0,
      eyeLook: { x: 0, y: 0 },
    };

    const chunks = this.world.ensureChunksForY(-18, 36);
    this.renderer.syncChunks(chunks);

    const sockL = getSocketWorldPos(this.robot, 'L');
    const sockR = getSocketWorldPos(this.robot, 'R');
    const hitL = raycastRock(sockL, { x: -0.82, y: 0.57 }, 12, chunks);
    const hitR = raycastRock(sockR, { x: 0.82, y: 0.57 }, 12, chunks);

    const anchorL = hitL ? hitL.point : { x: -3.55, y: 2.5 };
    const normL = hitL ? hitL.normal : { x: 1, y: 0 };
    const distL = Math.hypot(anchorL.x - sockL.x, anchorL.y - sockL.y);
    const natL = Math.max(PHYSICS.MIN_REST_LENGTH, distL * 0.94);
    const matL = computeRopeMaterial(natL);

    const anchorR = hitR ? hitR.point : { x: 3.55, y: 2.5 };
    const normR = hitR ? hitR.normal : { x: -1, y: 0 };
    const distR = Math.hypot(anchorR.x - sockR.x, anchorR.y - sockR.y);
    const natR = Math.max(PHYSICS.MIN_REST_LENGTH, distR * 0.94);
    const matR = computeRopeMaterial(natR);

    this.threads = {
      L: {
        id: 'L',
        status: 'ATTACHED',
        anchor: anchorL,
        anchorNormal: normL,
        tipPos: { ...anchorL },
        restLength: natL,
        naturalLength: natL,
        springK: matL.springK,
        springDamping: matL.springDamping,
        retractSpeed: matL.retractSpeed,
        thicknessScale: matL.thicknessScale,
        health: PHYSICS.ROPE_MAX_HEALTH,
        peakCycleStretch: 0,
        inStretchCycle: false,
        isAbrading: false,
        abradePoint: null,
        shootProgress: 1,
        willSnapInstantly: false,
        pendingNaturalLength: natL,
        stretchRatio: 1,
        winchLoad: 0,
      },
      R: {
        id: 'R',
        status: 'ATTACHED',
        anchor: anchorR,
        anchorNormal: normR,
        tipPos: { ...anchorR },
        restLength: natR,
        naturalLength: natR,
        springK: matR.springK,
        springDamping: matR.springDamping,
        retractSpeed: matR.retractSpeed,
        thicknessScale: matR.thicknessScale,
        health: PHYSICS.ROPE_MAX_HEALTH,
        peakCycleStretch: 0,
        inStretchCycle: false,
        isAbrading: false,
        abradePoint: null,
        shootProgress: 1,
        willSnapInstantly: false,
        pendingNaturalLength: natR,
        stretchRatio: 1,
        winchLoad: 0,
      },
    };

    this.activeLeg = 'L';
    this.phase = targetPhase;
    this.maxHeight = 0;
    this.newBestCelebrated = false;
    this.nextMilestone = 25;
    this.stepsCompleted = 0;
    this.lastStrataLabel = '';
    this.runElapsed = 0;
    this.lavaY = PHYSICS.LAVA_START_Y;
    this.lavaSizzleCooldown = 0;
    this.lavaCloseWarned = false;
    this.victoryCardDelay = 0;
    this.victoryConfettiCooldown = 0;
    this.activeTouchId = null;
    this.activeTouches.clear();
    this.lastTwoFingerDist = null;
    this.lastTwoFingerAvgY = null;
    this.lmbHeld = false;
    this.rmbHeld = false;
    this.keyWinchHeld = false;
    this.touchWinchHeld = false;
    this.currentWinchActive = false;
    this.targetZoom = 1.0;
    this.currentZoom = 1.0;
    this.updateZoomUI();
    this.winchBtn.classList.remove('active');
    this.accumulator = 0;

    this.rollNextRopeLength();
    this.renderer.snapCamera(this.robot, 1.0);
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private updateOverlays(): void {
    const isTitle = this.phase === 'TITLE';
    const isGameOver = this.phase === 'GAME_OVER';
    const isVictory = this.phase === 'VICTORY';
    const showDefaultCursor = isTitle || isGameOver || isVictory;

    this.titleOverlayEl.classList.toggle('hidden', !isTitle);
    this.gameoverOverlayEl.classList.toggle('hidden', !isGameOver);
    if (!isVictory) {
      this.victoryOverlayEl.classList.add('hidden');
    }
    this.hudEl.classList.toggle('hidden', isTitle);
    this.bottomBarEl.classList.toggle('hidden', isTitle || isGameOver || isVictory);
    this.canvasContainer.classList.toggle('show-cursor', showDefaultCursor);

    if (isTitle || isGameOver || isVictory) {
      this.ropeMeterLeftEl.classList.add('hidden');
      this.ropeMeterRightEl.classList.add('hidden');
      this.aimHealthBadgeEl.classList.add('hidden');
    }
  }

  private updateHud(): void {
    const displayHeight = Math.max(0, Math.min(this.difficulty.targetHeight, this.maxHeight));
    this.heightValEl.textContent = `${displayHeight.toFixed(1)} / ${this.difficulty.targetHeight}m`;
    this.bestValEl.textContent = `${Math.max(this.bestHeight, displayHeight).toFixed(1)}m`;

    const strata = getStrataLabel(this.robot.pos.y, this.difficulty.targetHeight);
    if (strata !== this.lastStrataLabel) {
      this.lastStrataLabel = strata;
      this.strataPillEl.textContent = strata;
    }

    const isLeft = this.activeLeg === 'L';
    const lenLabel = `${this.nextRopeLength.toFixed(1)}m`;
    this.turnPillEl.classList.toggle('leg-right', !isLeft);
    this.turnPillEl.classList.toggle('swinging', this.phase === 'SWINGING');

    if (this.phase === 'SWINGING') {
      this.turnLabelEl.textContent = isLeft
        ? `◀ SHOOT ${lenLabel} (BLUE)`
        : `SHOOT ${lenLabel} (GREEN) ▶`;
    } else {
      this.turnLabelEl.textContent = isLeft
        ? `◀ LEFT • ${lenLabel}`
        : `RIGHT • ${lenLabel} ▶`;
    }

    this.updateVitalsHud();
    this.updateLavaHud();
  }

  private updateLavaHud(): void {
    const gap = this.robot.pos.y - this.robot.radius - this.lavaY;
    if (gap <= 0) {
      this.lavaValEl.textContent = 'BURN!';
      this.lavaPillEl.classList.remove('warn');
      this.lavaPillEl.classList.add('danger');
    } else {
      this.lavaValEl.textContent = `${gap.toFixed(1)}m ▼`;
      this.lavaPillEl.classList.toggle('danger', gap < 4.5);
      this.lavaPillEl.classList.toggle('warn', gap >= 4.5 && gap < 10.0);
    }
  }

  private updateVitalsHud(): void {
    const hullPct = Math.max(0, Math.min(100, (this.robot.hull / this.robot.maxHull) * 100));
    this.hullFillEl.style.width = `${hullPct.toFixed(1)}%`;
    this.hullPctEl.textContent = `${Math.round(hullPct)}%`;
    this.hullMeterEl.classList.toggle('low', hullPct < 30);
    this.hullMeterEl.classList.toggle('warn', hullPct >= 30 && hullPct < 60);

    const batteryPct = Math.max(
      0,
      Math.min(100, (this.robot.battery / this.robot.maxBattery) * 100)
    );
    this.batteryFillEl.style.width = `${batteryPct.toFixed(1)}%`;
    this.batteryPctEl.textContent = `${Math.round(batteryPct)}%`;
    this.batteryMeterEl.classList.toggle('low', batteryPct < 25);
    this.winchBtn.classList.toggle('empty', batteryPct <= 0.5);
  }

  /** Updates the circular rope health meters near the robot body + live stretch-health badge near crosshair */
  private updateWorldBadges(): void {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') {
      this.ropeMeterLeftEl.classList.add('hidden');
      this.ropeMeterRightEl.classList.add('hidden');
      this.aimHealthBadgeEl.classList.add('hidden');
      return;
    }

    const updateRopeRing = (
      leg: LegId,
      meterEl: HTMLElement,
      arcEl: SVGCircleElement,
      pctEl: HTMLElement
    ) => {
      const th = this.threads[leg];
      if (th.status !== 'ATTACHED') {
        meterEl.classList.add('hidden');
        return;
      }

      const sock = getSocketWorldPos(this.robot, leg);
      const dx = th.anchor.x - sock.x;
      const dy = th.anchor.y - sock.y;
      const d = Math.hypot(dx, dy) || 1;
      const sideSign = leg === 'L' ? -1 : 1;
      const badgeWorld = {
        x: sock.x + sideSign * 0.62 + (dx / d) * 0.42,
        y: sock.y + 0.36 + (dy / d) * 0.42,
      };
      const screen = this.renderer.worldToScreen(badgeWorld);

      const health = Math.max(0, Math.min(100, th.health));
      const dashOffset = RING_CIRCUMFERENCE * (1 - health / 100);

      meterEl.classList.remove('hidden');
      meterEl.style.left = `${screen.x.toFixed(1)}px`;
      meterEl.style.top = `${screen.y.toFixed(1)}px`;
      arcEl.style.strokeDashoffset = dashOffset.toFixed(2);
      pctEl.textContent = `${Math.round(health)}`;

      const isActive = this.activeLeg === leg;
      const isDanger = health < 25;
      const isWarn = !isDanger && health < 55;
      meterEl.classList.toggle('leg-left', leg === 'L');
      meterEl.classList.toggle('leg-right', leg === 'R');
      meterEl.classList.toggle('active-leg', isActive && !isDanger && !isWarn);
      meterEl.classList.toggle('warn', isWarn);
      meterEl.classList.toggle('danger', isDanger);
      meterEl.classList.toggle('abrading', th.isAbrading);
    };

    updateRopeRing('L', this.ropeMeterLeftEl, this.ropeArcLeftEl, this.ropePctLeftEl);
    updateRopeRing('R', this.ropeMeterRightEl, this.ropeArcRightEl, this.ropePctRightEl);

    // Live aim stretch-health preview near crosshair (tinted to match active leg!)
    if (this.currentAim && (this.phase === 'TWO_LEGS' || this.phase === 'SWINGING')) {
      const screen = this.renderer.worldToScreen(this.currentAim.crosshair);
      this.aimHealthBadgeEl.classList.remove('hidden');
      this.aimHealthBadgeEl.style.left = `${screen.x.toFixed(1)}px`;
      this.aimHealthBadgeEl.style.top = `${screen.y.toFixed(1)}px`;
      this.aimHealthBadgeEl.classList.toggle('leg-right', this.activeLeg === 'R');

      if (this.currentAim.willSnapInstantly) {
        this.aimHealthBadgeEl.textContent = 'OVER-STRETCH: CRACK!';
        this.aimHealthBadgeEl.classList.remove('warn');
        this.aimHealthBadgeEl.classList.add('danger');
      } else {
        const hp = Math.round(this.currentAim.predictedHealth);
        const lift = Math.max(0, this.currentAim.distance - this.currentAim.naturalLength);
        this.aimHealthBadgeEl.textContent =
          lift > 0.15
            ? `${hp}% HP • +${lift.toFixed(1)}m pull`
            : `${hp}% HP • slack`;
        this.aimHealthBadgeEl.classList.toggle('danger', hp < 30);
        this.aimHealthBadgeEl.classList.toggle('warn', hp >= 30 && hp < 65);
      }
    } else {
      this.aimHealthBadgeEl.classList.add('hidden');
    }
  }

  private updateHint(): void {
    if (
      this.phase === 'TITLE' ||
      this.phase === 'GAME_OVER' ||
      this.phase === 'VICTORY' ||
      this.stepsCompleted >= 2
    ) {
      this.hintBannerEl.classList.add('hidden');
      return;
    }

    this.hintBannerEl.classList.remove('hidden');
    const len = this.nextRopeLength.toFixed(1);
    const handColor = this.activeLeg === 'L' ? 'blue LEFT' : 'green RIGHT';
    if (this.phase === 'SWINGING') {
      this.hintTextEl.textContent = `Bold line = ${len}m rope size. Thin line = elastic stretch that hoists you up!`;
    } else {
      this.hintTextEl.textContent = `Hold cavern to drop ${handColor} leg & swing — bold dash = ${len}m rope, thin = stretch!`;
    }
  }

  private showToast(text: string, variant: 'danger' | 'gold' | 'fuel' = 'danger'): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden', 'toast-gold', 'toast-fuel');
    if (variant === 'gold') {
      this.toastEl.classList.add('toast-gold');
    } else if (variant === 'fuel') {
      this.toastEl.classList.add('toast-fuel');
    }
    this.toastTimer = 1.35;
  }

  private getEffectivePointerScreen(clientX: number, clientY: number, isTouch: boolean): Vec2 {
    return {
      x: clientX,
      y: isTouch ? clientY + TOUCH_AIM_OFFSET_Y : clientY,
    };
  }

  private setTargetZoom(nextZoom: number): void {
    this.targetZoom = Math.max(0.85, Math.min(2.25, nextZoom));
    this.updateZoomUI();
  }

  private updateZoomUI(): void {
    const isDefault = Math.abs(this.targetZoom - 1.0) < 0.04;
    this.zoomBtnEl.classList.toggle('hidden', isDefault);
    this.zoomBtnEl.textContent = `${this.targetZoom.toFixed(1)}×`;
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') return;
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * Math.min(0.22, Math.abs(e.deltaY) * 0.0014);
    this.setTargetZoom(this.targetZoom + delta);
  };

  private beginAimAndDrop(screenPos: Vec2): void {
    this.pointerInitialized = true;
    this.pointerScreen = screenPos;

    if (this.phase === 'TWO_LEGS') {
      const activeThread = this.threads[this.activeLeg];
      if (activeThread.status === 'ATTACHED') {
        activeThread.status = 'DETACHED';
        activeThread.isAbrading = false;
        activeThread.abradePoint = null;
        activeThread.stretchRatio = 0;

        this.renderer.spawnBurst(
          activeThread.anchor,
          activeThread.anchorNormal,
          this.activeLeg === 'L' ? COLORS.LEFT_LEG : COLORS.RIGHT_LEG,
          8,
          1.2,
          4.2
        );
        this.sound.playDetach();
      }

      this.phase = 'SWINGING';
      this.updateHud();
      this.updateHint();
    }
  }

  private onMouseDown = (e: MouseEvent): void => {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') return;
    this.sound.unlock();
    this.isPointerTouch = false;
    this.pointerInitialized = true;
    this.pointerScreen = { x: e.clientX, y: e.clientY };

    if (e.button === 2) {
      e.preventDefault();
      this.rmbHeld = true;
      return;
    }

    if (e.button === 0) {
      e.preventDefault();
      this.lmbHeld = true;
      this.beginAimAndDrop({ x: e.clientX, y: e.clientY });
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isPointerTouch) return;
    this.rmbHeld = (e.buttons & 2) !== 0;
    this.pointerInitialized = true;
    this.pointerScreen = { x: e.clientX, y: e.clientY };
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) {
      this.rmbHeld = false;
      return;
    }
    if (e.button === 0 && this.lmbHeld) {
      this.lmbHeld = false;
      this.pointerScreen = { x: e.clientX, y: e.clientY };
      if (this.phase === 'SWINGING') {
        this.fireActiveThread();
      }
    }
  };

  private onTouchPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') return;

    e.preventDefault();
    this.sound.unlock();
    this.isPointerTouch = true;
    this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activeTouches.size >= 2) {
      this.activeTouchId = null;
      const pts = Array.from(this.activeTouches.values());
      this.lastTwoFingerDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.lastTwoFingerAvgY = (pts[0].y + pts[1].y) * 0.5;
      return;
    }

    if (this.activeTouchId !== null) return;
    this.activeTouchId = e.pointerId;
    this.beginAimAndDrop(this.getEffectivePointerScreen(e.clientX, e.clientY, true));
  };

  private onTouchPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    if (!this.activeTouches.has(e.pointerId)) return;

    e.preventDefault();
    this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activeTouches.size >= 2) {
      const pts = Array.from(this.activeTouches.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const avgY = (pts[0].y + pts[1].y) * 0.5;

      if (this.lastTwoFingerDist !== null && this.lastTwoFingerAvgY !== null) {
        const pinchDelta = dist - this.lastTwoFingerDist;
        const swipeDeltaY = avgY - this.lastTwoFingerAvgY;

        if (Math.abs(pinchDelta) > Math.abs(swipeDeltaY) * 0.75) {
          this.setTargetZoom(this.targetZoom - pinchDelta * 0.0045);
        } else {
          this.setTargetZoom(this.targetZoom + swipeDeltaY * 0.005);
        }
      }

      this.lastTwoFingerDist = dist;
      this.lastTwoFingerAvgY = avgY;
      return;
    }

    if (this.activeTouchId === e.pointerId) {
      this.pointerInitialized = true;
      this.pointerScreen = this.getEffectivePointerScreen(e.clientX, e.clientY, true);
    }
  };

  private onTouchPointerUp = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    this.activeTouches.delete(e.pointerId);

    if (this.activeTouches.size < 2) {
      this.lastTwoFingerDist = null;
      this.lastTwoFingerAvgY = null;
    }

    if (this.activeTouchId !== e.pointerId) return;
    e.preventDefault();
    this.pointerScreen = this.getEffectivePointerScreen(e.clientX, e.clientY, true);
    this.activeTouchId = null;

    if (this.phase === 'SWINGING') {
      this.fireActiveThread();
    }
  };

  private onTouchPointerCancel = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    this.activeTouches.delete(e.pointerId);
    if (this.activeTouches.size < 2) {
      this.lastTwoFingerDist = null;
      this.lastTwoFingerAvgY = null;
    }
    if (this.activeTouchId !== e.pointerId) return;
    this.activeTouchId = null;
    if (this.phase === 'SWINGING') {
      this.fireActiveThread();
    }
  };

  private fireActiveThread(): void {
    const chunks = this.world.getAllActiveChunks();
    const worldCrosshair = this.renderer.screenToWorld(this.pointerScreen.x, this.pointerScreen.y);
    const aim = computeAimPreview(
      this.robot,
      this.activeLeg,
      worldCrosshair,
      chunks,
      this.nextRopeLength,
      this.difficulty.maxExcessRatio
    );
    this.currentAim = aim;

    const thread = this.threads[this.activeLeg];
    thread.status = 'SHOOTING';
    thread.shootProgress = 0;
    thread.tipPos = { ...aim.origin };
    thread.anchor = { ...aim.hitPoint };
    thread.anchorNormal = { ...aim.hitNormal };
    thread.willSnapInstantly = aim.willSnapInstantly;
    thread.pendingNaturalLength = this.nextRopeLength;
    thread.isAbrading = false;
    thread.abradePoint = null;

    this.sound.playShoot();
    this.phase = 'SHOOTING';
    this.updateHud();
  }

  private updateShootingAnimation(dt: number): void {
    const thread = this.threads[this.activeLeg];
    const otherLeg: LegId = this.activeLeg === 'L' ? 'R' : 'L';
    const origin = getSocketWorldPos(this.robot, this.activeLeg);

    if (thread.status === 'SHOOTING') {
      thread.shootProgress += dt / PHYSICS.SHOOT_DURATION;
      const t = Math.min(1, thread.shootProgress);
      thread.tipPos.x = origin.x + (thread.anchor.x - origin.x) * t;
      thread.tipPos.y = origin.y + (thread.anchor.y - origin.y) * t;

      if (t >= 1) {
        const attachDist = Math.hypot(thread.anchor.x - origin.x, thread.anchor.y - origin.y);
        const natLen = thread.pendingNaturalLength;
        const initialDmg = thread.willSnapInstantly
          ? 100
          : computeInitialStretchDamage(attachDist, natLen, this.difficulty.maxExcessRatio);
        const remainingHealth = Math.max(0, 100 - initialDmg);

        if (remainingHealth > 0) {
          const mat = computeRopeMaterial(natLen);
          thread.status = 'ATTACHED';
          thread.naturalLength = natLen;
          // Start restLength slightly below attachDist if stretched so you immediately feel the elastic yank, then contract all the way back to naturalLength!
          thread.restLength =
            attachDist > natLen ? Math.max(natLen, attachDist * 0.86) : natLen;
          thread.springK = mat.springK;
          thread.springDamping = mat.springDamping;
          thread.retractSpeed = mat.retractSpeed;
          thread.thicknessScale = mat.thicknessScale;
          thread.health = remainingHealth;
          thread.inStretchCycle = false;
          thread.peakCycleStretch = 0;

          const legBright =
            this.activeLeg === 'L' ? COLORS.LEFT_LEG_BRIGHT : COLORS.RIGHT_LEG_BRIGHT;
          this.renderer.spawnBurst(
            thread.anchor,
            thread.anchorNormal,
            remainingHealth < 45 ? COLORS.WARN_ROPE : legBright,
            15,
            2.2,
            6.6
          );
          this.sound.playAttach(Math.min(1, attachDist / 10));

          // Alternate leg and roll a fresh random natural length for the new turn!
          this.activeLeg = otherLeg;
          this.stepsCompleted++;
          this.rollNextRopeLength();
          this.phase = 'TWO_LEGS';
          this.updateHud();
          this.updateHint();
          return;
        }

        // Stretched past breaking limit or open space -> cracks instantly! Roll a fresh rope length for retry.
        this.renderer.spawnBurst(
          thread.anchor,
          thread.anchorNormal,
          COLORS.DANGER_ROPE,
          16,
          2.2,
          6.8
        );
        thread.status = 'DETACHED';
        thread.stretchRatio = 0;
        this.sound.playRopeSnap();
        this.renderer.addShake(0.16);
        this.showToast('OVER-STRETCHED — ROPE CRACKED!', 'danger');

        this.rollNextRopeLength();
        this.phase = 'TWO_LEGS';
        this.updateHud();
        this.updateHint();
      }
    }
  }

  private triggerVictory(): void {
    if (this.phase === 'VICTORY' || this.phase === 'GAME_OVER') return;
    this.phase = 'VICTORY';
    this.activeTouchId = null;
    this.activeTouches.clear();
    this.lmbHeld = false;
    this.rmbHeld = false;
    this.keyWinchHeld = false;
    this.touchWinchHeld = false;
    this.currentWinchActive = false;

    this.maxHeight = Math.max(this.maxHeight, this.difficulty.targetHeight);
    if (this.maxHeight > this.bestHeight) {
      this.bestHeight = this.maxHeight;
      this.saveBestHeight(this.bestHeight);
    }

    const mins = Math.floor(this.runElapsed / 60);
    const secs = Math.floor(this.runElapsed % 60);
    this.victoryHeightEl.textContent = `${this.difficulty.targetHeight}m`;
    this.victoryHullEl.textContent = `${Math.round(this.robot.hull)}%`;
    this.victoryTimeEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;

    this.sound.playVictoryFanfare();
    this.showToast('SURFACE REACHED — SCIENTIST EXTRACTING SAMPLE!', 'fuel');
    this.setTargetZoom(1.15);
    this.victoryCardDelay = 1.75; // Let player enjoy watching the happy scientist jump & celebrate first!

    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private triggerGameOver(reason: string): void {
    if (this.phase === 'GAME_OVER') return;
    this.phase = 'GAME_OVER';
    this.activeTouchId = null;
    this.activeTouches.clear();
    this.lmbHeld = false;
    this.rmbHeld = false;

    const finalH = Math.max(0, this.maxHeight);
    const isNewBest = finalH > this.bestHeight && finalH >= 1.0;
    if (finalH > this.bestHeight) {
      this.bestHeight = finalH;
      this.saveBestHeight(this.bestHeight);
    }

    this.gameoverReasonEl.textContent = reason;
    this.finalHeightEl.textContent = `${finalH.toFixed(1)}m`;
    this.finalBestEl.textContent = `${this.bestHeight.toFixed(1)}m`;
    this.newBestBadgeEl.classList.toggle('hidden', !isNewBest);

    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private isWinchRequested(): boolean {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.phase === 'VICTORY') return false;
    return this.rmbHeld || this.keyWinchHeld || this.touchWinchHeld;
  }

  private fixedStep(dt: number): void {
    const viewSpanDown = 22 * Math.max(1, this.currentZoom);
    const viewSpanUp = 36 * Math.max(1, this.currentZoom);
    const chunks = this.world.ensureChunksForY(
      this.robot.pos.y - viewSpanDown,
      this.robot.pos.y + viewSpanUp
    );
    this.renderer.syncChunks(chunks);

    if (this.phase === 'SHOOTING') {
      this.updateShootingAnimation(dt);
    }

    const wantWinch = this.isWinchRequested();
    const hasAttachedRope =
      this.threads.L.status === 'ATTACHED' || this.threads.R.status === 'ATTACHED';
    if (this.winchSoundCooldown > 0) this.winchSoundCooldown -= dt;
    if (this.emptyBatteryCooldown > 0) this.emptyBatteryCooldown -= dt;

    if (wantWinch && hasAttachedRope) {
      if (this.robot.battery > 0) {
        this.currentWinchActive = true;
        if (this.winchSoundCooldown <= 0) {
          const avgLoad = Math.max(this.threads.L.winchLoad, this.threads.R.winchLoad);
          this.sound.playWinchPulse(avgLoad);
          this.winchSoundCooldown = 0.14;
        }
      } else {
        this.currentWinchActive = false;
        if (this.emptyBatteryCooldown <= 0) {
          this.sound.playEmptyFuel();
          this.showToast('BATTERY DEPLETED!', 'danger');
          this.emptyBatteryCooldown = 0.9;
        }
      }
    } else {
      this.currentWinchActive = false;
    }

    if (this.phase === 'VICTORY') {
      // Gently let GEO-07 settle inside the sunlit research tent while scientist celebrates!
      stepPhysics(this.robot, this.threads, chunks, dt, false, 0, false);
      this.victoryConfettiCooldown -= dt;
      if (this.victoryConfettiCooldown <= 0) {
        const camp = this.world.getSurfaceCamp();
        const colors = [COLORS.LEFT_LEG_BRIGHT, COLORS.RIGHT_LEG_BRIGHT, 0xfbbf24, 0xffffff];
        const col = colors[Math.floor(Math.random() * colors.length)];
        this.renderer.spawnBurst(
          { x: camp.centerX + (Math.random() - 0.5) * 9, y: camp.y + 3.5 + Math.random() * 2.5 },
          { x: 0, y: 1 },
          col,
          10,
          2.0,
          6.5
        );
        this.victoryConfettiCooldown = 0.28;
      }
      if (this.victoryCardDelay > 0) {
        this.victoryCardDelay -= dt;
        if (this.victoryCardDelay <= 0) {
          this.victoryOverlayEl.classList.remove('hidden');
        }
      }
      return;
    }

    if (this.phase !== 'GAME_OVER') {
      if (this.phase !== 'TITLE') {
        this.runElapsed += dt;
      }
      const { collisions, snaps } = stepPhysics(
        this.robot,
        this.threads,
        chunks,
        dt,
        this.currentWinchActive,
        this.difficulty.batteryBurnRate,
        this.phase !== 'TITLE',
        this.difficulty.fatigueMult,
        this.difficulty.maxExcessRatio,
        this.difficulty.wallDamageMult
      );

      for (const snap of snaps) {
        this.sound.playRopeSnap();
        this.renderer.addShake(0.24);
        this.renderer.spawnBurst(
          snap.point,
          { x: 0, y: 1 },
          snap.reason === 'abrade' ? COLORS.WARN_ROPE : COLORS.DANGER_ROPE,
          20,
          2.5,
          8.0
        );
        this.showToast(
          snap.reason === 'abrade' ? 'ROPE FRAYED & SNAPPED!' : 'ROPE OVER-STRETCHED & SNAPPED!',
          'danger'
        );

        // If support leg snapped while activeLeg is still attached, switch activeLeg so player doesn't drop their only remaining rope!
        if (
          this.phase !== 'TITLE' &&
          snap.legId !== this.activeLeg &&
          this.threads[this.activeLeg].status === 'ATTACHED'
        ) {
          this.activeLeg = snap.legId;
          this.rollNextRopeLength();
          this.updateHud();
          this.updateHint();
        }
      }

      if (this.phase !== 'TITLE') {
        const picked = collectBatteryCells(this.robot, chunks);
        if (picked.length > 0) {
          for (const b of picked) {
            this.renderer.spawnBurst(
              { x: b.x, y: b.y },
              { x: 0, y: 1 },
              COLORS.BATTERY_CORE,
              18,
              2.5,
              7.5
            );
          }
          this.sound.playRefuel();
          this.showToast(`+${picked.length * PHYSICS.BATTERY_CELL_AMOUNT}% BATTERY`, 'fuel');
          this.renderer.syncChunks(chunks);
        }
        this.updateVitalsHud();
      }

      for (const ev of collisions) {
        if (ev.damage > 0 && this.phase !== 'TITLE') {
          const heavy = ev.damage >= 16;
          if (heavy) {
            this.sound.playSpikeHit();
          } else {
            this.sound.playRockBump(ev.impactSpeed);
          }
          this.renderer.addShake(Math.min(0.48, 0.1 + ev.damage * 0.014));
          this.renderer.spawnBurst(
            ev.point,
            ev.normal,
            heavy ? COLORS.DANGER_ROPE : 0xfbbf24,
            Math.min(26, 8 + Math.round(ev.damage * 0.6)),
            2.4,
            8.5
          );
          if (ev.damage >= 12) {
            this.showToast(`HULL IMPACT -${Math.round(ev.damage)}%`, 'danger');
          }
          this.updateVitalsHud();

          if (this.robot.hull <= 0) {
            this.threads.L.status = 'DETACHED';
            this.threads.R.status = 'DETACHED';
            this.renderer.spawnBurst(this.robot.pos, { x: 0, y: 1 }, 0xffffff, 30, 4, 12);
            this.triggerGameOver('GEO-07 hull fractured from cavern wall impacts.');
            return;
          }
        } else {
          this.sound.playRockBump(ev.impactSpeed);
          this.renderer.spawnBurst(ev.point, ev.normal, 0x94a3b8, 6, 1.4, 4.2);
        }
      }

      if (this.phase !== 'TITLE') {
        // Advance rising volcanic magma filling the borehole & apply heat/burn effects
        if (this.lavaSizzleCooldown > 0) this.lavaSizzleCooldown -= dt;
        const lavaRes = stepLava(
          this.lavaY,
          this.robot,
          this.threads,
          dt,
          this.runElapsed,
          this.difficulty.lavaRiseSpeed,
          this.difficulty.targetHeight
        );
        this.lavaY = lavaRes.lavaY;
        this.updateLavaHud();

        for (const snap of lavaRes.burnedSnaps) {
          this.sound.playRopeSnap();
          this.renderer.addShake(0.2);
          this.renderer.spawnBurst(snap.point, { x: 0, y: 1 }, COLORS.LAVA_CORE, 18, 2.2, 7.2);
          this.showToast('ROPE MELTED BY MAGMA!', 'danger');

          if (
            snap.legId !== this.activeLeg &&
            this.threads[this.activeLeg].status === 'ATTACHED'
          ) {
            this.activeLeg = snap.legId;
            this.rollNextRopeLength();
            this.updateHud();
            this.updateHint();
          }
        }

        const lavaGap = this.robot.pos.y - this.robot.radius - this.lavaY;
        if (lavaGap < 6.5 && !this.lavaCloseWarned && !lavaRes.touchingLava) {
          this.lavaCloseWarned = true;
          this.showToast('MAGMA RISING — KEEP CLIMBING!', 'danger');
        } else if (lavaGap > 14.0) {
          this.lavaCloseWarned = false;
        }

        if (lavaRes.touchingLava) {
          this.updateVitalsHud();
          if (this.lavaSizzleCooldown <= 0) {
            this.sound.playLavaSizzle(lavaRes.submersion > 0.35);
            this.renderer.addShake(lavaRes.submersion > 0.35 ? 0.24 : 0.14);
            this.renderer.spawnBurst(
              { x: this.robot.pos.x, y: this.lavaY + 0.1 },
              { x: 0, y: 1 },
              COLORS.LAVA_BRIGHT,
              14,
              2.5,
              7.8
            );
            this.showToast('MAGMA BURN — CLIMB UP!', 'danger');
            this.lavaSizzleCooldown = 0.24;
          }

          if (this.robot.hull <= 0) {
            this.threads.L.status = 'DETACHED';
            this.threads.R.status = 'DETACHED';
            this.renderer.spawnBurst(
              { x: this.robot.pos.x, y: this.lavaY + 0.2 },
              { x: 0, y: 1 },
              COLORS.LAVA_CORE,
              36,
              3.5,
              11.5
            );
            this.sound.playLavaSizzle(true);
            this.triggerGameOver('GEO-07 was consumed by rising volcanic magma.');
            return;
          }
        }

        if (this.robot.pos.y > this.maxHeight) {
          this.maxHeight = this.robot.pos.y;
          const clampedH = Math.min(this.difficulty.targetHeight, this.maxHeight);
          this.heightValEl.textContent = `${clampedH.toFixed(1)} / ${this.difficulty.targetHeight}m`;

          if (this.bestHeight > 2 && this.maxHeight > this.bestHeight && !this.newBestCelebrated) {
            this.newBestCelebrated = true;
            this.sound.playMilestone();
            this.showToast('NEW RECORD ASCENT!', 'gold');
          }

          if (this.maxHeight >= this.nextMilestone && this.nextMilestone < this.difficulty.targetHeight - 5) {
            this.sound.playMilestone();
            this.showToast(`${this.nextMilestone}m ASCENDED!`, 'gold');
            this.nextMilestone += 25;
          }

          if (this.maxHeight > this.bestHeight) {
            this.bestValEl.textContent = `${this.maxHeight.toFixed(1)}m`;
          }
        }

        const strata = getStrataLabel(this.robot.pos.y, this.difficulty.targetHeight);
        if (strata !== this.lastStrataLabel) {
          this.lastStrataLabel = strata;
          this.strataPillEl.textContent = strata;
        }

        // Check if GEO-07 reached the surface scientific research tent!
        const camp = this.world.getSurfaceCamp();
        const insideTentX = Math.abs(this.robot.pos.x - camp.centerX) <= camp.tentHalfWidth + 2;
        const landedOnPlatform =
          this.robot.pos.y >= camp.y + 0.2 &&
          Math.abs(this.robot.pos.x - camp.centerX) >= camp.holeHalfWidth - 0.35;
        const clearedBorehole = this.robot.pos.y >= camp.y + 1.35;
        if (insideTentX && (landedOnPlatform || clearedBorehole)) {
          this.triggerVictory();
          return;
        }

        const abyssY = Math.max(-6.5, this.maxHeight - PHYSICS.ABYSS_DROP_LIMIT);
        if (this.robot.pos.y < abyssY) {
          this.sound.playSpikeHit();
          this.triggerGameOver('Tether recovery failed — lost into the deep core abyss.');
        }
      }
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsedTime += rawDt;

    this.accumulator += rawDt;
    while (this.accumulator >= PHYSICS.FIXED_DT) {
      this.fixedStep(PHYSICS.FIXED_DT);
      this.accumulator -= PHYSICS.FIXED_DT;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= rawDt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
      }
    }

    if (this.phase === 'TWO_LEGS' || this.phase === 'SWINGING') {
      let worldCrosshair: Vec2;
      if (this.pointerInitialized) {
        worldCrosshair = this.renderer.screenToWorld(this.pointerScreen.x, this.pointerScreen.y);
      } else {
        worldCrosshair = {
          x: this.robot.pos.x + (this.activeLeg === 'L' ? -3.4 : 3.4),
          y: this.robot.pos.y + 3.6,
        };
      }
      this.currentAim = computeAimPreview(
        this.robot,
        this.activeLeg,
        worldCrosshair,
        this.world.getAllActiveChunks(),
        this.nextRopeLength,
        this.difficulty.maxExcessRatio
      );
    } else {
      this.currentAim = null;
    }

    this.currentZoom += (this.targetZoom - this.currentZoom) * (1 - Math.exp(-9 * rawDt));

    const spineAheadX = this.world.sampleSpine(this.robot.pos.y + 5.5 * this.currentZoom).x;

    this.renderer.render(
      this.robot,
      this.threads,
      this.activeLeg,
      this.phase,
      this.currentAim,
      this.currentWinchActive,
      spineAheadX,
      this.currentZoom,
      this.lavaY,
      rawDt,
      this.elapsedTime
    );

    this.updateWorldBadges();
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
  }
}
