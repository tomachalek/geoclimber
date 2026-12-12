import { SoundEngine } from './audio';
import { BIOMES, COLORS, DIFFICULTIES, PHYSICS } from './constants';
import {
  collectFuelBottles,
  computeAimPreview,
  computeRopeMaterial,
  computeRopeTTL,
  getSocketWorldPos,
  raycastRock,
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
import { WorldGenerator } from './worldGen';

const BEST_STORAGE_KEY = 'elastor_best_height_v1';
const DIFF_STORAGE_KEY = 'elastor_difficulty_v1';
const TOUCH_AIM_OFFSET_Y = -58;

export class ElastorGame {
  private readonly renderer: GameRenderer;
  private readonly world = new WorldGenerator();
  private readonly sound = new SoundEngine();

  private difficulty: DifficultyConfig;
  private robot!: RobotState;
  private threads!: Record<LegId, ThreadState>;
  private activeLeg: LegId = 'L';
  private phase: PlayPhase = 'TITLE';

  private maxHeight = 0;
  private bestHeight = 0;
  private newBestCelebrated = false;
  private nextMilestone = 25;
  private stepsCompleted = 0;
  private lastBiomeIdx = -1;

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
  private keyLeftHeld = false;
  private keyRightHeld = false;
  private touchSwingLeft = false;
  private touchSwingRight = false;
  private currentSwingInput = 0;
  private swingSoundCooldown = 0;
  private emptyFuelCooldown = 0;

  // Loop timing
  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private elapsedTime = 0;
  private toastTimer = 0;

  // DOM elements
  private readonly canvasContainer: HTMLElement;
  private readonly ttlLeftEl: HTMLElement;
  private readonly ttlRightEl: HTMLElement;
  private readonly aimTtlBadgeEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly heightValEl: HTMLElement;
  private readonly bestValEl: HTMLElement;
  private readonly strataPillEl: HTMLElement;
  private readonly turnPillEl: HTMLElement;
  private readonly turnLabelEl: HTMLElement;
  private readonly hullMeterEl: HTMLElement;
  private readonly hullFillEl: HTMLElement;
  private readonly hullPctEl: HTMLElement;
  private readonly fuelMeterEl: HTMLElement;
  private readonly fuelFillEl: HTMLElement;
  private readonly fuelPctEl: HTMLElement;
  private readonly hintBannerEl: HTMLElement;
  private readonly hintTextEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly titleOverlayEl: HTMLElement;
  private readonly gameoverOverlayEl: HTMLElement;
  private readonly gameoverReasonEl: HTMLElement;
  private readonly finalHeightEl: HTMLElement;
  private readonly finalBestEl: HTMLElement;
  private readonly newBestBadgeEl: HTMLElement;
  private readonly soundOnIcon: HTMLElement;
  private readonly soundOffIcon: HTMLElement;
  private readonly zoomBtnEl: HTMLElement;
  private readonly bottomBarEl: HTMLElement;
  private readonly swingLeftBtn: HTMLElement;
  private readonly swingRightBtn: HTMLElement;
  private readonly diffButtons: HTMLButtonElement[];

  constructor() {
    this.canvasContainer = document.getElementById('canvas-container')!;
    this.ttlLeftEl = document.getElementById('ttl-left')!;
    this.ttlRightEl = document.getElementById('ttl-right')!;
    this.aimTtlBadgeEl = document.getElementById('aim-ttl-badge')!;
    this.hudEl = document.getElementById('hud')!;
    this.heightValEl = document.getElementById('height-value')!;
    this.bestValEl = document.getElementById('best-value')!;
    this.strataPillEl = document.getElementById('strata-pill')!;
    this.turnPillEl = document.getElementById('turn-pill')!;
    this.turnLabelEl = document.getElementById('turn-label')!;
    this.hullMeterEl = document.getElementById('hull-meter')!;
    this.hullFillEl = document.getElementById('hull-fill')!;
    this.hullPctEl = document.getElementById('hull-pct')!;
    this.fuelMeterEl = document.getElementById('fuel-meter')!;
    this.fuelFillEl = document.getElementById('fuel-fill')!;
    this.fuelPctEl = document.getElementById('fuel-pct')!;
    this.hintBannerEl = document.getElementById('hint-banner')!;
    this.hintTextEl = document.getElementById('hint-text')!;
    this.toastEl = document.getElementById('toast')!;
    this.titleOverlayEl = document.getElementById('title-overlay')!;
    this.gameoverOverlayEl = document.getElementById('gameover-overlay')!;
    this.gameoverReasonEl = document.getElementById('gameover-reason')!;
    this.finalHeightEl = document.getElementById('final-height')!;
    this.finalBestEl = document.getElementById('final-best')!;
    this.newBestBadgeEl = document.getElementById('new-best-badge')!;
    this.soundOnIcon = document.getElementById('sound-on-icon')!;
    this.soundOffIcon = document.getElementById('sound-off-icon')!;
    this.zoomBtnEl = document.getElementById('zoom-btn')!;
    this.bottomBarEl = document.getElementById('bottom-bar')!;
    this.swingLeftBtn = document.getElementById('swing-left-btn')!;
    this.swingRightBtn = document.getElementById('swing-right-btn')!;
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
      const raw = localStorage.getItem(BEST_STORAGE_KEY);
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
      const raw = localStorage.getItem(DIFF_STORAGE_KEY);
      if (raw === 'easy' || raw === 'normal' || raw === 'hard') return raw;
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

    // Independent mouse events so LMB + RMB chording always works cleanly
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);

    // Touch events (single-finger aim/swing + two-finger pinch/swipe zoom)
    canvas.addEventListener('pointerdown', this.onTouchPointerDown, { passive: false });
    window.addEventListener('pointermove', this.onTouchPointerMove, { passive: false });
    window.addEventListener('pointerup', this.onTouchPointerUp, { passive: false });
    window.addEventListener('pointercancel', this.onTouchPointerCancel, { passive: false });

    // Mouse wheel tactical zoom
    canvas.addEventListener('wheel', this.onWheel, { passive: false });

    // Prevent context menu during play so RMB can swing smoothly
    window.addEventListener('contextmenu', (e) => {
      if (this.phase !== 'TITLE' && this.phase !== 'GAME_OVER') {
        e.preventDefault();
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('blur', () => {
      this.lmbHeld = false;
      this.rmbHeld = false;
      this.keyLeftHeld = false;
      this.keyRightHeld = false;
      this.touchSwingLeft = false;
      this.touchSwingRight = false;
      this.activeTouches.clear();
      this.activeTouchId = null;
      this.lastTwoFingerDist = null;
      this.lastTwoFingerAvgY = null;
      this.swingLeftBtn.classList.remove('active');
      this.swingRightBtn.classList.remove('active');
    });

    // Touch swing-pump thumb buttons
    const bindSwingPad = (el: HTMLElement, side: 'L' | 'R') => {
      const setHeld = (held: boolean) => {
        if (side === 'L') this.touchSwingLeft = held;
        else this.touchSwingRight = held;
        el.classList.toggle('active', held);
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.sound.unlock();
        el.setPointerCapture(e.pointerId);
        setHeld(true);
      });
      el.addEventListener('pointerup', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setHeld(false);
      });
      el.addEventListener('pointercancel', () => setHeld(false));
      el.addEventListener('lostpointercapture', () => setHeld(false));
    };
    bindSwingPad(this.swingLeftBtn, 'L');
    bindSwingPad(this.swingRightBtn, 'R');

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
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        this.keyLeftHeld = true;
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        this.keyRightHeld = true;
      } else if (e.code === 'Digit0') {
        this.setTargetZoom(1.0);
      } else if (e.code === 'KeyR' && this.phase !== 'TITLE') {
        this.initRun('TWO_LEGS');
      } else if ((e.code === 'Space' || e.code === 'Enter') && this.phase === 'TITLE') {
        this.sound.unlock();
        this.initRun('TWO_LEGS');
      } else if ((e.code === 'Space' || e.code === 'Enter') && this.phase === 'GAME_OVER') {
        this.sound.unlock();
        this.initRun('TWO_LEGS');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        this.keyLeftHeld = false;
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        this.keyRightHeld = false;
      }
    });
  }

  private initRun(targetPhase: 'TITLE' | 'TWO_LEGS'): void {
    this.world.reset(Date.now(), this.difficulty.bottlesPerChunk);
    this.renderer.clearChunks();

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
      fuel: PHYSICS.MAX_FUEL,
      maxFuel: PHYSICS.MAX_FUEL,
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
    const hitL = raycastRock(sockL, { x: -0.82, y: 0.57 }, PHYSICS.ROPE_HARD_SNAP_DIST, chunks);
    const hitR = raycastRock(sockR, { x: 0.82, y: 0.57 }, PHYSICS.ROPE_HARD_SNAP_DIST, chunks);

    const anchorL = hitL ? hitL.point : { x: -3.55, y: 2.5 };
    const normL = hitL ? hitL.normal : { x: 1, y: 0 };
    const distL = Math.hypot(anchorL.x - sockL.x, anchorL.y - sockL.y);
    const matL = computeRopeMaterial(distL);
    const ttlL = Math.max(12, computeRopeTTL(distL, this.difficulty.ttlMult));

    const anchorR = hitR ? hitR.point : { x: 3.55, y: 2.5 };
    const normR = hitR ? hitR.normal : { x: -1, y: 0 };
    const distR = Math.hypot(anchorR.x - sockR.x, anchorR.y - sockR.y);
    const matR = computeRopeMaterial(distR);
    const ttlR = Math.max(12, computeRopeTTL(distR, this.difficulty.ttlMult));

    this.threads = {
      L: {
        id: 'L',
        status: 'ATTACHED',
        anchor: anchorL,
        anchorNormal: normL,
        tipPos: { ...anchorL },
        restLength: Math.max(PHYSICS.MIN_REST_LENGTH, distL * 0.94),
        targetRestLength: Math.max(PHYSICS.MIN_REST_LENGTH, distL * 0.94),
        springK: matL.springK,
        springDamping: matL.springDamping,
        retractSpeed: matL.retractSpeed,
        thicknessScale: matL.thicknessScale,
        ttl: ttlL,
        maxTtl: ttlL,
        isAbrading: false,
        abradePoint: null,
        shootProgress: 1,
        willSnapInstantly: false,
        pendingTtl: ttlL,
        stretchRatio: 1,
      },
      R: {
        id: 'R',
        status: 'ATTACHED',
        anchor: anchorR,
        anchorNormal: normR,
        tipPos: { ...anchorR },
        restLength: Math.max(PHYSICS.MIN_REST_LENGTH, distR * 0.94),
        targetRestLength: Math.max(PHYSICS.MIN_REST_LENGTH, distR * 0.94),
        springK: matR.springK,
        springDamping: matR.springDamping,
        retractSpeed: matR.retractSpeed,
        thicknessScale: matR.thicknessScale,
        ttl: ttlR,
        maxTtl: ttlR,
        isAbrading: false,
        abradePoint: null,
        shootProgress: 1,
        willSnapInstantly: false,
        pendingTtl: ttlR,
        stretchRatio: 1,
      },
    };

    this.activeLeg = 'L';
    this.phase = targetPhase;
    this.maxHeight = 0;
    this.newBestCelebrated = false;
    this.nextMilestone = 25;
    this.stepsCompleted = 0;
    this.lastBiomeIdx = -1;
    this.activeTouchId = null;
    this.activeTouches.clear();
    this.lastTwoFingerDist = null;
    this.lastTwoFingerAvgY = null;
    this.lmbHeld = false;
    this.rmbHeld = false;
    this.touchSwingLeft = false;
    this.touchSwingRight = false;
    this.currentSwingInput = 0;
    this.targetZoom = 1.0;
    this.currentZoom = 1.0;
    this.updateZoomUI();
    this.swingLeftBtn.classList.remove('active');
    this.swingRightBtn.classList.remove('active');
    this.accumulator = 0;

    this.renderer.snapCamera(this.robot, 1.0);
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private updateOverlays(): void {
    const isTitle = this.phase === 'TITLE';
    const isGameOver = this.phase === 'GAME_OVER';
    const showDefaultCursor = isTitle || isGameOver;

    this.titleOverlayEl.classList.toggle('hidden', !isTitle);
    this.gameoverOverlayEl.classList.toggle('hidden', !isGameOver);
    this.hudEl.classList.toggle('hidden', isTitle);
    this.bottomBarEl.classList.toggle('hidden', isTitle || isGameOver);
    this.canvasContainer.classList.toggle('show-cursor', showDefaultCursor);

    if (isTitle || isGameOver) {
      this.ttlLeftEl.classList.add('hidden');
      this.ttlRightEl.classList.add('hidden');
      this.aimTtlBadgeEl.classList.add('hidden');
    }
  }

  private updateHud(): void {
    const displayHeight = Math.max(0, this.maxHeight);
    this.heightValEl.textContent = `${displayHeight.toFixed(1)}m`;
    this.bestValEl.textContent = `${Math.max(this.bestHeight, displayHeight).toFixed(1)}m`;

    const biomeIdx = Math.max(0, Math.floor(Math.max(0, this.robot.pos.y) / 36)) % BIOMES.length;
    if (biomeIdx !== this.lastBiomeIdx) {
      this.lastBiomeIdx = biomeIdx;
      this.strataPillEl.textContent = BIOMES[biomeIdx].name;
    }

    const isLeft = this.activeLeg === 'L';
    this.turnPillEl.classList.toggle('swinging', this.phase === 'SWINGING');

    if (this.phase === 'SWINGING') {
      this.turnLabelEl.textContent = isLeft ? '◀ RELEASE TO SHOOT' : 'RELEASE TO SHOOT ▶';
    } else {
      this.turnLabelEl.textContent = isLeft ? '◀ ACTIVE: LEFT LEG' : 'ACTIVE: RIGHT LEG ▶';
    }

    this.updateVitalsHud();
  }

  private updateVitalsHud(): void {
    const hullPct = Math.max(0, Math.min(100, (this.robot.hull / this.robot.maxHull) * 100));
    this.hullFillEl.style.width = `${hullPct.toFixed(1)}%`;
    this.hullPctEl.textContent = `${Math.round(hullPct)}%`;
    this.hullMeterEl.classList.toggle('low', hullPct < 30);
    this.hullMeterEl.classList.toggle('warn', hullPct >= 30 && hullPct < 60);

    const fuelPct = Math.max(0, Math.min(100, (this.robot.fuel / this.robot.maxFuel) * 100));
    this.fuelFillEl.style.width = `${fuelPct.toFixed(1)}%`;
    this.fuelPctEl.textContent = `${Math.round(fuelPct)}%`;
    this.fuelMeterEl.classList.toggle('low', fuelPct < 25);
    this.swingLeftBtn.classList.toggle('empty', fuelPct <= 0.5);
    this.swingRightBtn.classList.toggle('empty', fuelPct <= 0.5);
  }

  /** Updates the remaining-seconds TTL labels floating right beside the robot body + live aim TTL badge */
  private updateWorldBadges(): void {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') {
      this.ttlLeftEl.classList.add('hidden');
      this.ttlRightEl.classList.add('hidden');
      this.aimTtlBadgeEl.classList.add('hidden');
      return;
    }

    const updateRopeBadge = (leg: LegId, el: HTMLElement) => {
      const th = this.threads[leg];
      if (th.status !== 'ATTACHED') {
        el.classList.add('hidden');
        return;
      }

      const sock = getSocketWorldPos(this.robot, leg);
      const dx = th.anchor.x - sock.x;
      const dy = th.anchor.y - sock.y;
      const d = Math.hypot(dx, dy) || 1;
      // Place badge neatly near robot shoulder, slightly along the rope direction so left & right never collide
      const sideSign = leg === 'L' ? -1 : 1;
      const badgeWorld = {
        x: sock.x + sideSign * 0.55 + (dx / d) * 0.45,
        y: sock.y + 0.35 + (dy / d) * 0.45,
      };
      const screen = this.renderer.worldToScreen(badgeWorld);

      el.classList.remove('hidden');
      el.style.left = `${screen.x.toFixed(1)}px`;
      el.style.top = `${screen.y.toFixed(1)}px`;
      el.textContent = `${th.isAbrading ? '⚡' : ''}${th.ttl.toFixed(1)}s`;

      const isActive = this.activeLeg === leg;
      const isDanger = th.ttl < 2.2;
      const isWarn = !isDanger && th.ttl < 5.0;
      el.classList.toggle('active-leg', isActive && !isDanger && !isWarn);
      el.classList.toggle('warn', isWarn);
      el.classList.toggle('danger', isDanger);
      el.classList.toggle('abrading', th.isAbrading);
    };

    updateRopeBadge('L', this.ttlLeftEl);
    updateRopeBadge('R', this.ttlRightEl);

    // Live predicted TTL badge near the crosshair while aiming
    if (this.currentAim && (this.phase === 'TWO_LEGS' || this.phase === 'SWINGING')) {
      const screen = this.renderer.worldToScreen(this.currentAim.crosshair);
      this.aimTtlBadgeEl.classList.remove('hidden');
      this.aimTtlBadgeEl.style.left = `${screen.x.toFixed(1)}px`;
      this.aimTtlBadgeEl.style.top = `${screen.y.toFixed(1)}px`;

      if (this.currentAim.willSnapInstantly) {
        this.aimTtlBadgeEl.textContent = 'CRACK!';
        this.aimTtlBadgeEl.classList.remove('warn');
        this.aimTtlBadgeEl.classList.add('danger');
      } else {
        const ttl = this.currentAim.predictedTtl;
        this.aimTtlBadgeEl.textContent = `${ttl.toFixed(1)}s`;
        this.aimTtlBadgeEl.classList.toggle('danger', ttl < 2.5);
        this.aimTtlBadgeEl.classList.toggle('warn', ttl >= 2.5 && ttl < 6.0);
      }
    } else {
      this.aimTtlBadgeEl.classList.add('hidden');
    }
  }

  private updateHint(): void {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.stepsCompleted >= 2) {
      this.hintBannerEl.classList.add('hidden');
      return;
    }

    this.hintBannerEl.classList.remove('hidden');
    const legName = this.activeLeg === 'L' ? 'LEFT' : 'RIGHT';
    if (this.phase === 'SWINGING') {
      this.hintTextEl.textContent = `Swinging! Release to shoot ${legName} rope — closer rocks last much longer!`;
    } else {
      this.hintTextEl.textContent = `Hold cavern to drop pink ${legName} leg & swing — release to shoot!`;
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
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') return;
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * Math.min(0.22, Math.abs(e.deltaY) * 0.0014);
    this.setTargetZoom(this.targetZoom + delta);
  };

  private beginAimAndDrop(screenPos: Vec2): void {
    this.pointerInitialized = true;
    this.pointerScreen = screenPos;

    if (this.phase === 'TWO_LEGS') {
      const activeThread = this.threads[this.activeLeg];
      // Only drop activeLeg if currently attached (if it snapped or cracked earlier, jump straight into live aiming!)
      if (activeThread.status === 'ATTACHED') {
        activeThread.status = 'DETACHED';
        activeThread.isAbrading = false;
        activeThread.abradePoint = null;
        activeThread.stretchRatio = 0;

        this.renderer.spawnBurst(
          activeThread.anchor,
          activeThread.anchorNormal,
          COLORS.ACTIVE_LEG,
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
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') return;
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
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') return;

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
      this.difficulty.ttlMult
    );
    this.currentAim = aim;

    const thread = this.threads[this.activeLeg];
    thread.status = 'SHOOTING';
    thread.shootProgress = 0;
    thread.tipPos = { ...aim.origin };
    thread.anchor = { ...aim.hitPoint };
    thread.anchorNormal = { ...aim.hitNormal };
    thread.willSnapInstantly = aim.willSnapInstantly;
    thread.pendingTtl = aim.predictedTtl;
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
        const liveTtl = thread.willSnapInstantly
          ? 0
          : computeRopeTTL(attachDist, this.difficulty.ttlMult);

        if (liveTtl > 0) {
          const mat = computeRopeMaterial(attachDist);
          thread.status = 'ATTACHED';
          thread.restLength = Math.max(PHYSICS.MIN_REST_LENGTH, attachDist);
          thread.targetRestLength = Math.max(
            PHYSICS.MIN_REST_LENGTH,
            attachDist * mat.retractFactor
          );
          thread.springK = mat.springK;
          thread.springDamping = mat.springDamping;
          thread.retractSpeed = mat.retractSpeed;
          thread.thicknessScale = mat.thicknessScale;
          thread.ttl = liveTtl;
          thread.maxTtl = liveTtl;

          this.renderer.spawnBurst(
            thread.anchor,
            thread.anchorNormal,
            liveTtl < 3.0 ? COLORS.WARN_ROPE : COLORS.ACTIVE_LEG_BRIGHT,
            15,
            2.2,
            6.6
          );
          this.sound.playAttach(attachDist / PHYSICS.ROPE_HARD_SNAP_DIST);

          // Alternate active leg cleanly (if other leg is still attached, or ready to shoot it!)
          this.activeLeg = otherLeg;
          this.stepsCompleted++;
          this.phase = 'TWO_LEGS';
          this.updateHud();
          this.updateHint();
          return;
        }

        // Too long or open space -> cracks instantly! Keep activeLeg ready to shoot again!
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
        this.renderer.addShake(0.14);
        this.showToast('TOO FAR — ROPE CRACKED!', 'danger');

        this.phase = 'TWO_LEGS';
        this.updateHud();
        this.updateHint();
      }
    }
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

  private computeSwingInput(): number {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') return 0;

    let input = 0;
    if (this.keyLeftHeld || this.touchSwingLeft) input -= 1;
    if (this.keyRightHeld || this.touchSwingRight) input += 1;

    if (input === 0 && this.rmbHeld && this.pointerInitialized) {
      const worldAim = this.renderer.screenToWorld(this.pointerScreen.x, this.pointerScreen.y);
      const dx = worldAim.x - this.robot.pos.x;
      if (Math.abs(dx) > 0.14) {
        input = Math.max(-1, Math.min(1, dx / 0.65));
      }
    }

    return Math.max(-1, Math.min(1, input));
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

    const rawSwing = this.computeSwingInput();
    if (this.swingSoundCooldown > 0) this.swingSoundCooldown -= dt;
    if (this.emptyFuelCooldown > 0) this.emptyFuelCooldown -= dt;

    if (Math.abs(rawSwing) > 0.2) {
      if (this.robot.fuel > 0) {
        this.currentSwingInput = rawSwing;
        if (this.swingSoundCooldown <= 0) {
          this.sound.playSwingPulse();
          this.swingSoundCooldown = 0.22;
        }
      } else {
        this.currentSwingInput = 0;
        if (this.emptyFuelCooldown <= 0) {
          this.sound.playEmptyFuel();
          this.showToast('THRUSTER FUEL EMPTY!', 'danger');
          this.emptyFuelCooldown = 0.9;
        }
      }
    } else {
      this.currentSwingInput = 0;
    }

    if (this.phase !== 'GAME_OVER') {
      const { collisions, snaps } = stepPhysics(
        this.robot,
        this.threads,
        chunks,
        dt,
        this.currentSwingInput,
        this.difficulty.fuelBurnRate,
        this.phase !== 'TITLE'
      );

      // Handle ropes snapping when TTL runs out (normal or accelerated by rock abrasion!)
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
          snap.reason === 'abrade' ? 'ROPE FRAYED & CRACKED!' : 'ROPE CRACKED!',
          'danger'
        );

        // If the support leg snapped while activeLeg is still attached, switch activeLeg to the snapped leg so player doesn't drop their only remaining rope!
        if (
          this.phase !== 'TITLE' &&
          snap.legId !== this.activeLeg &&
          this.threads[this.activeLeg].status === 'ATTACHED'
        ) {
          this.activeLeg = snap.legId;
          this.updateHud();
          this.updateHint();
        }
      }

      // Check collectible fuel canisters along the climb
      if (this.phase !== 'TITLE') {
        const picked = collectFuelBottles(this.robot, chunks);
        if (picked.length > 0) {
          for (const b of picked) {
            this.renderer.spawnBurst(
              { x: b.x, y: b.y },
              { x: 0, y: 1 },
              COLORS.FUEL_LIQUID,
              18,
              2.5,
              7.5
            );
          }
          this.sound.playRefuel();
          this.showToast(`+${picked.length * PHYSICS.FUEL_BOTTLE_AMOUNT}% THRUSTER FUEL`, 'fuel');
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
        if (this.robot.pos.y > this.maxHeight) {
          this.maxHeight = this.robot.pos.y;
          this.heightValEl.textContent = `${this.maxHeight.toFixed(1)}m`;

          const biomeIdx =
            Math.max(0, Math.floor(Math.max(0, this.robot.pos.y) / 36)) % BIOMES.length;
          if (biomeIdx !== this.lastBiomeIdx) {
            this.lastBiomeIdx = biomeIdx;
            this.strataPillEl.textContent = BIOMES[biomeIdx].name;
          }

          if (this.bestHeight > 2 && this.maxHeight > this.bestHeight && !this.newBestCelebrated) {
            this.newBestCelebrated = true;
            this.sound.playMilestone();
            this.showToast('NEW RECORD ASCENT!', 'gold');
          }

          if (this.maxHeight >= this.nextMilestone) {
            this.sound.playMilestone();
            this.showToast(`${this.nextMilestone}m ASCENDED!`, 'gold');
            this.nextMilestone += 25;
          }

          if (this.maxHeight > this.bestHeight) {
            this.bestValEl.textContent = `${this.maxHeight.toFixed(1)}m`;
          }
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
        this.difficulty.ttlMult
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
      this.currentSwingInput,
      spineAheadX,
      this.currentZoom,
      rawDt,
      this.elapsedTime
    );

    this.updateWorldBadges();
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
  }
}
