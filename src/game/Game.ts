import { SoundEngine } from './audio';
import { BIOMES, COLORS, DIFFICULTIES, PHYSICS } from './constants';
import {
  ARROW_FLIGHT_SPEED,
  ARROW_MAX_FLIGHT_DIST,
  buildRopeOption,
  collectFuelBottles,
  computeAimPreview,
  findNearestUpwardRockDistance,
  getSocketWorldPos,
  raycastRock,
  stepArrowsAndHangingRopes,
  stepPhysics,
} from './physics';
import { GameRenderer } from './renderer';
import type {
  AimPreview,
  DifficultyConfig,
  DifficultyId,
  FlyingRopeArrow,
  HangingRope,
  LegId,
  PlayPhase,
  RobotState,
  RopeOption,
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

  // Detached flying rope arrows & dangling hanging ropes in the cavern
  private flyingArrows: FlyingRopeArrow[] = [];
  private hangingRopes: HangingRope[] = [];
  private nextArrowId = 1;
  private nextHangingRopeId = 1;

  // Persistent tether spool belt (used slot refills; others stay!)
  private ropeHand: RopeOption[] = [];
  private selectedRopeIndex: number | null = null;
  private hoveredRopeIndex: number | null = null;
  private lastRefilledIndex: number | null = null;
  private nextRopeOptionId = 1;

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
  private readonly mergeTimerPillEl: HTMLElement;
  private readonly mergeTimerValEl: HTMLElement;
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
  private readonly ropeTrayEl: HTMLElement;
  private readonly ropeTrayLabelEl: HTMLElement;
  private readonly ropeCardsEl: HTMLElement;
  private readonly swingLeftBtn: HTMLElement;
  private readonly swingRightBtn: HTMLElement;
  private readonly diffButtons: HTMLButtonElement[];

  constructor() {
    this.canvasContainer = document.getElementById('canvas-container')!;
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
    this.mergeTimerPillEl = document.getElementById('merge-timer-pill')!;
    this.mergeTimerValEl = document.getElementById('merge-timer-val')!;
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
    this.ropeTrayEl = document.getElementById('rope-tray')!;
    this.ropeTrayLabelEl = document.getElementById('rope-tray-label')!;
    this.ropeCardsEl = document.getElementById('rope-cards')!;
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

    // Mouse events handled independently of Pointer Events so LMB + RMB simultaneous chording ALWAYS works!
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);

    // Touch events handled via Pointer Events (supporting single-finger aim + two-finger pinch/swipe zoom)
    canvas.addEventListener('pointerdown', this.onTouchPointerDown, { passive: false });
    window.addEventListener('pointermove', this.onTouchPointerMove, { passive: false });
    window.addEventListener('pointerup', this.onTouchPointerUp, { passive: false });
    window.addEventListener('pointercancel', this.onTouchPointerCancel, { passive: false });

    // Mouse wheel tactical zoom
    canvas.addEventListener('wheel', this.onWheel, { passive: false });

    // Prevent context menu so right-click can be used smoothly for rope-swinging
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

    // Difficulty picker buttons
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

    // Main menu / Game Over / HUD buttons
    document.getElementById('play-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('SELECT_ROPE');
    });

    document.getElementById('retry-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('SELECT_ROPE');
    });

    document.getElementById('menu-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('TITLE');
    });

    document.getElementById('restart-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.initRun('SELECT_ROPE');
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
        this.initRun('SELECT_ROPE');
      } else if ((e.code === 'Space' || e.code === 'Enter') && this.phase === 'TITLE') {
        this.sound.unlock();
        this.initRun('SELECT_ROPE');
      } else if ((e.code === 'Space' || e.code === 'Enter') && this.phase === 'GAME_OVER') {
        this.sound.unlock();
        this.initRun('SELECT_ROPE');
      } else if (
        (this.phase === 'SELECT_ROPE' || this.phase === 'TWO_LEGS') &&
        (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4')
      ) {
        const idx = parseInt(e.code.replace('Digit', ''), 10) - 1;
        if (idx >= 0 && idx < this.ropeHand.length) {
          this.sound.unlock();
          this.selectRopeOption(idx);
        }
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

  private initRun(targetPhase: 'TITLE' | 'SELECT_ROPE'): void {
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

    // Attach both starting threads onto the initial left & right spiky rock outcrops
    const sockL = getSocketWorldPos(this.robot, 'L');
    const sockR = getSocketWorldPos(this.robot, 'R');
    const hitL = raycastRock(sockL, { x: -0.82, y: 0.57 }, PHYSICS.MAX_THREAD_LENGTH, chunks);
    const hitR = raycastRock(sockR, { x: 0.82, y: 0.57 }, PHYSICS.MAX_THREAD_LENGTH, chunks);

    const anchorL = hitL ? hitL.point : { x: -3.55, y: 2.5 };
    const normL = hitL ? hitL.normal : { x: 1, y: 0 };
    const distL = Math.hypot(anchorL.x - sockL.x, anchorL.y - sockL.y);

    const anchorR = hitR ? hitR.point : { x: 3.55, y: 2.5 };
    const normR = hitR ? hitR.normal : { x: -1, y: 0 };
    const distR = Math.hypot(anchorR.x - sockR.x, anchorR.y - sockR.y);

    const startSpool = buildRopeOption(0, 5.2);
    this.threads = {
      L: {
        id: 'L',
        status: 'ATTACHED',
        anchor: anchorL,
        anchorNormal: normL,
        tipPos: { ...anchorL },
        restLength: Math.max(PHYSICS.MIN_REST_LENGTH, distL * 0.94),
        targetRestLength: Math.max(PHYSICS.MIN_REST_LENGTH, distL * 0.94),
        springK: startSpool.springK,
        springDamping: startSpool.springDamping,
        retractSpeed: startSpool.retractSpeed,
        thicknessScale: startSpool.thicknessScale,
        integrity: 1,
        isAbrading: false,
        abradePoint: null,
        isMerged: false,
        mergeTimer: 0,
        mergeMaxTime: 5,
        shootProgress: 1,
        shootHitKind: 'rock',
        targetHangingRopeId: null,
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
        springK: startSpool.springK,
        springDamping: startSpool.springDamping,
        retractSpeed: startSpool.retractSpeed,
        thicknessScale: startSpool.thicknessScale,
        integrity: 1,
        isAbrading: false,
        abradePoint: null,
        isMerged: false,
        mergeTimer: 0,
        mergeMaxTime: 5,
        shootProgress: 1,
        shootHitKind: 'rock',
        targetHangingRopeId: null,
        stretchRatio: 1,
      },
    };

    this.flyingArrows = [];
    this.hangingRopes = [];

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

    if (targetPhase === 'SELECT_ROPE') {
      this.initRopeBelt();
    } else {
      this.ropeHand = [];
      this.selectedRopeIndex = null;
      this.hoveredRopeIndex = null;
      this.lastRefilledIndex = null;
    }

    this.renderer.snapCamera(this.robot);
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private randomSpoolLength(): number {
    const minL = this.difficulty.minRopeLen;
    const maxL = this.difficulty.maxRopeLen;
    return minL + Math.random() * (maxL - minL);
  }

  /** Deals the initial persistent spool belt at run start with balanced short-to-long spread */
  private initRopeBelt(): void {
    const count = this.difficulty.ropeChoices;
    const minL = this.difficulty.minRopeLen;
    const maxL = this.difficulty.maxRopeLen;
    const span = maxL - minL;

    const lengths: number[] = [];
    for (let i = 0; i < count; i++) {
      // Stratified random bands so your opening belt has both short power spools and a long reach spool
      const bandLow = minL + (i / count) * span;
      const bandHigh = minL + ((i + 1) / count) * span;
      lengths.push(bandLow + Math.random() * (bandHigh - bandLow));
    }

    this.ropeHand = lengths.map((len) => buildRopeOption(this.nextRopeOptionId++, len));
    this.ensureBeltHasViableSpool(count - 1);
    this.selectedRopeIndex = null;
    this.hoveredRopeIndex = null;
    this.lastRefilledIndex = null;
    this.phase = 'SELECT_ROPE';
    this.renderRopeCards();
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  /** Continuous conveyor belt: remove the spent spool, shift remaining left, and slide a brand-new spool onto the end! */
  private consumeAndRefillSpool(usedIndex: number): void {
    const idx =
      usedIndex >= 0 && usedIndex < this.ropeHand.length ? usedIndex : 0;

    // Remove used spool so remaining spools shift left cleanly
    this.ropeHand.splice(idx, 1);

    // Slight variety nudge relative to remaining belt spools
    const minL = this.difficulty.minRopeLen;
    const maxL = this.difficulty.maxRopeLen;
    let newLen = this.randomSpoolLength();
    if (this.ropeHand.length > 0) {
      const allLong = this.ropeHand.every((o) => o.length > 6.0);
      const allShort = this.ropeHand.every((o) => o.length < 4.8);
      if (allLong && Math.random() < 0.65) {
        newLen = minL + Math.random() * Math.min(2.0, (maxL - minL) * 0.45);
      } else if (allShort && Math.random() < 0.65) {
        newLen = maxL - Math.random() * Math.min(2.0, (maxL - minL) * 0.45);
      }
    }

    // New spool arrives continuously at the right end of the belt
    this.ropeHand.push(buildRopeOption(this.nextRopeOptionId++, newLen));
    const newestIdx = this.ropeHand.length - 1;
    this.ensureBeltHasViableSpool(newestIdx);

    this.selectedRopeIndex = null;
    this.hoveredRopeIndex = null;
    this.lastRefilledIndex = newestIdx;
    this.phase = 'SELECT_ROPE';
    this.renderRopeCards();
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private ensureBeltHasViableSpool(fallbackSlot: number): void {
    const chunks = this.world.getAllActiveChunks();
    const origin = getSocketWorldPos(this.robot, this.activeLeg);
    const maxL = this.difficulty.maxRopeLen;
    const nearestRock = findNearestUpwardRockDistance(origin, chunks, maxL + 1.5);
    const minViable = Math.min(maxL, Math.max(this.difficulty.minRopeLen + 1.0, nearestRock + 0.9));

    const longestInBelt = Math.max(...this.ropeHand.map((o) => o.length));
    if (longestInBelt < minViable) {
      const boosted = Math.min(
        maxL,
        minViable + Math.random() * Math.max(0.4, maxL - minViable)
      );
      this.ropeHand[fallbackSlot] = buildRopeOption(this.nextRopeOptionId++, boosted);
    }
  }

  private getSelectedRopeOption(): RopeOption | null {
    if (this.selectedRopeIndex === null) return null;
    return this.ropeHand[this.selectedRopeIndex] ?? null;
  }

  private getSelectedRopeLength(): number | null {
    return this.getSelectedRopeOption()?.length ?? null;
  }

  private selectRopeOption(index: number): void {
    if (this.phase !== 'SELECT_ROPE' && this.phase !== 'TWO_LEGS') return;
    if (index < 0 || index >= this.ropeHand.length) return;

    this.selectedRopeIndex = index;
    this.hoveredRopeIndex = null;
    this.lastRefilledIndex = null;
    this.phase = 'TWO_LEGS';
    this.sound.playSelectRope();

    this.renderRopeCards();
    this.updateOverlays();
    this.updateHud();
    this.updateHint();
  }

  private renderRopeCards(): void {
    this.ropeCardsEl.innerHTML = '';
    const canPick = this.phase === 'SELECT_ROPE' || this.phase === 'TWO_LEGS';
    const needsPick = this.phase === 'SELECT_ROPE';

    this.ropeTrayEl.classList.toggle('needs-pick', needsPick);
    const legName = this.activeLeg === 'L' ? 'LEFT' : 'RIGHT';
    if (needsPick) {
      this.ropeTrayLabelEl.textContent = `PICK TETHER SPOOL (${legName} LEG)`;
    } else if (this.selectedRopeIndex !== null && this.ropeHand[this.selectedRopeIndex]) {
      const len = this.ropeHand[this.selectedRopeIndex].length.toFixed(1);
      this.ropeTrayLabelEl.textContent =
        this.phase === 'TWO_LEGS'
          ? `ARMED ${len}m — HOLD CAVERN TO SWING`
          : `ACTIVE SPOOL: ${len}m`;
    }

    this.ropeHand.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rope-card';
      const isSelected = this.selectedRopeIndex === idx;
      if (isSelected) btn.classList.add('selected');
      if (!canPick && !isSelected) btn.classList.add('locked-out');
      if (this.lastRefilledIndex === idx) btn.classList.add('refilled');
      btn.disabled = !canPick;

      const pct = Math.max(
        18,
        Math.min(100, ((opt.length - 2.2) / (8.6 - 2.2)) * 100)
      );
      const pullLabel =
        opt.pullTier === 3 ? '▲▲▲ FIRM' : opt.pullTier === 2 ? '▲▲ BAL' : '▲ FLEX';

      btn.innerHTML = `
        <span class="rope-card-key">${idx + 1}</span>
        <span class="rope-card-len">${opt.length.toFixed(1)}m</span>
        <div class="rope-card-bar-wrap">
          <div class="rope-card-bar" style="width:${pct.toFixed(0)}%"></div>
        </div>
        <span class="rope-card-pull tier-${opt.pullTier}">${pullLabel}</span>
      `;

      btn.addEventListener('pointerenter', () => {
        if (this.phase === 'SELECT_ROPE') {
          this.hoveredRopeIndex = idx;
        }
      });
      btn.addEventListener('pointerleave', () => {
        if (this.hoveredRopeIndex === idx) {
          this.hoveredRopeIndex = null;
        }
      });
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.sound.unlock();
        this.selectRopeOption(idx);
      });

      this.ropeCardsEl.appendChild(btn);
    });
  }

  private updateOverlays(): void {
    const isTitle = this.phase === 'TITLE';
    const isGameOver = this.phase === 'GAME_OVER';
    const showDefaultCursor = isTitle || isGameOver || this.phase === 'SELECT_ROPE';

    this.titleOverlayEl.classList.toggle('hidden', !isTitle);
    this.gameoverOverlayEl.classList.toggle('hidden', !isGameOver);
    this.hudEl.classList.toggle('hidden', isTitle);
    this.bottomBarEl.classList.toggle('hidden', isTitle || isGameOver);
    this.canvasContainer.classList.toggle('show-cursor', showDefaultCursor);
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

    if (this.phase === 'SELECT_ROPE') {
      this.turnLabelEl.textContent = isLeft ? '◀ PICK SPOOL: LEFT' : 'PICK SPOOL: RIGHT ▶';
    } else if (this.phase === 'SWINGING') {
      this.turnLabelEl.textContent = isLeft ? '◀ RELEASE TO SHOOT' : 'RELEASE TO SHOOT ▶';
    } else if (this.phase === 'ONE_LEG_FREE') {
      this.turnLabelEl.textContent = isLeft ? '◀ AIM & RETRY LEFT' : 'AIM & RETRY RIGHT ▶';
    } else {
      this.turnLabelEl.textContent = isLeft ? '◀ ACTIVE: LEFT LEG' : 'ACTIVE: RIGHT LEG ▶';
    }

    this.updateVitalsHud();
  }

  private updateVitalsHud(): void {
    // Continuous Health / Hull Integrity bar (0..100%)
    const hullPct = Math.max(0, Math.min(100, (this.robot.hull / this.robot.maxHull) * 100));
    this.hullFillEl.style.width = `${hullPct.toFixed(1)}%`;
    this.hullPctEl.textContent = `${Math.round(hullPct)}%`;
    this.hullMeterEl.classList.toggle('low', hullPct < 30);
    this.hullMeterEl.classList.toggle('warn', hullPct >= 30 && hullPct < 60);

    // Thruster Fuel bar (0..100%)
    const fuelPct = Math.max(0, Math.min(100, (this.robot.fuel / this.robot.maxFuel) * 100));
    this.fuelFillEl.style.width = `${fuelPct.toFixed(1)}%`;
    this.fuelPctEl.textContent = `${Math.round(fuelPct)}%`;
    this.fuelMeterEl.classList.toggle('low', fuelPct < 25);
    this.swingLeftBtn.classList.toggle('empty', fuelPct <= 0.5);
    this.swingRightBtn.classList.toggle('empty', fuelPct <= 0.5);

    // Merged/spliced tether rapid-deterioration countdown badge
    let activeMergeTimer: number | null = null;
    let activeMergeMax = 5;
    for (const legId of ['L', 'R'] as const) {
      const th = this.threads[legId];
      if (th.status === 'ATTACHED' && th.isMerged) {
        if (activeMergeTimer === null || th.mergeTimer < activeMergeTimer) {
          activeMergeTimer = th.mergeTimer;
          activeMergeMax = th.mergeMaxTime;
        }
      }
    }
    if (activeMergeTimer !== null && this.phase !== 'TITLE' && this.phase !== 'GAME_OVER') {
      this.mergeTimerPillEl.classList.remove('hidden');
      this.mergeTimerValEl.textContent = `${activeMergeTimer.toFixed(1)}s`;
      this.mergeTimerPillEl.classList.toggle('urgent', activeMergeTimer / Math.max(0.1, activeMergeMax) < 0.45);
    } else {
      this.mergeTimerPillEl.classList.add('hidden');
    }
  }

  private updateHint(): void {
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER' || this.stepsCompleted >= 2) {
      this.hintBannerEl.classList.add('hidden');
      return;
    }

    this.hintBannerEl.classList.remove('hidden');
    const legName = this.activeLeg === 'L' ? 'LEFT' : 'RIGHT';
    if (this.phase === 'SELECT_ROPE') {
      this.hintTextEl.textContent = `Pick one of the tether spools below to set your ${legName} leg reach!`;
    } else if (this.phase === 'SWINGING') {
      this.hintTextEl.textContent = `Swinging! Aim inside the pink ring and release to fire ${legName} tether!`;
    } else if (this.phase === 'ONE_LEG_FREE') {
      this.hintTextEl.textContent = `Missed rock! Aim inside the pink ring and release to stick ${legName} leg!`;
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
    this.toastTimer = 1.4;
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
    if (this.phase === 'SELECT_ROPE') {
      this.showToast('PICK A TETHER SPOOL FIRST!', 'danger');
      return;
    }

    this.pointerInitialized = true;
    this.pointerScreen = screenPos;

    if (this.phase === 'TWO_LEGS') {
      const activeThread = this.threads[this.activeLeg];
      // Only detach activeLeg if it's currently attached (if it snapped or missed earlier, go straight to live aiming!)
      if (activeThread.status === 'ATTACHED') {
        activeThread.status = 'DETACHED';
        activeThread.isMerged = false;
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
      this.renderRopeCards();
      this.updateHud();
      this.updateHint();
    } else if (this.phase === 'ONE_LEG_FREE') {
      this.phase = 'SWINGING';
      this.updateHud();
      this.updateHint();
    }
  }

  // --- Desktop Mouse Handlers (independent LMB + RMB for seamless chording!) ---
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

  // --- Mobile Touch Handlers (single-finger aim/swing + two-finger pinch/swipe zoom) ---
  private onTouchPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') return;

    e.preventDefault();
    this.sound.unlock();
    this.isPointerTouch = true;
    this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Entering two-finger zoom gesture!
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

    // Two-finger pinch OR two-finger vertical swipe zoom!
    if (this.activeTouches.size >= 2) {
      const pts = Array.from(this.activeTouches.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const avgY = (pts[0].y + pts[1].y) * 0.5;

      if (this.lastTwoFingerDist !== null && this.lastTwoFingerAvgY !== null) {
        const pinchDelta = dist - this.lastTwoFingerDist;
        const swipeDeltaY = avgY - this.lastTwoFingerAvgY;

        // Support both pinch-to-zoom and parallel two-finger vertical swipe!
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
    const chosenSpool = this.getSelectedRopeOption();
    const maxLen = chosenSpool?.length ?? PHYSICS.MAX_THREAD_LENGTH;
    const usedSlot = this.selectedRopeIndex ?? 0;
    const chunks = this.world.getAllActiveChunks();
    const worldCrosshair = this.renderer.screenToWorld(this.pointerScreen.x, this.pointerScreen.y);
    const aim = computeAimPreview(
      this.robot,
      this.activeLeg,
      worldCrosshair,
      chunks,
      maxLen,
      this.threads,
      this.hangingRopes
    );
    this.currentAim = aim;

    const thread = this.threads[this.activeLeg];

    // Beyond the circle -> launch detached flying rope arrow across ANY distance!
    if (aim.hitKind === 'arrow_rock' || aim.hitKind === 'arrow_miss') {
      const dx = aim.hitPoint.x - aim.origin.x;
      const dy = aim.hitPoint.y - aim.origin.y;
      const d = Math.hypot(dx, dy) || 1;
      const dir = { x: dx / d, y: dy / d };
      const spool = chosenSpool ?? buildRopeOption(0, maxLen);

      this.flyingArrows.push({
        id: this.nextArrowId++,
        origin: { ...aim.origin },
        pos: { ...aim.origin },
        dir,
        speed: ARROW_FLIGHT_SPEED,
        spoolLength: spool.length,
        thicknessScale: spool.thicknessScale,
        traveled: 0,
        maxDist: ARROW_MAX_FLIGHT_DIST,
        hitPoint: aim.hitKind === 'arrow_rock' ? { ...aim.hitPoint } : null,
        hitNormal: { ...aim.hitNormal },
        hitDist: aim.distance,
      });

      thread.status = 'DETACHED';
      thread.stretchRatio = 0;
      thread.isMerged = false;
      this.sound.playShoot();

      // Immediately consume spool & slide a fresh spool into the belt!
      // Keep activeLeg on this detached leg so the player can pick a spool and catch the hanging rope!
      this.consumeAndRefillSpool(usedSlot);
      return;
    }

    // Inside the circle -> direct fast tether shot (rock, hanging rope catch, or splice onto other rope)
    thread.status = 'SHOOTING';
    thread.shootProgress = 0;
    thread.tipPos = { ...aim.origin };
    thread.shootHitKind = aim.hitKind;
    thread.targetHangingRopeId = aim.hangingRopeId;
    thread.anchor = { ...aim.hitPoint };
    thread.anchorNormal = { ...aim.hitNormal };
    thread.integrity = 1;
    thread.isAbrading = false;
    thread.abradePoint = null;
    thread.isMerged = false;

    this.sound.playShoot();
    this.phase = 'SHOOTING';
    this.updateHud();
  }

  private updateShootingAnimation(dt: number): void {
    const thread = this.threads[this.activeLeg];
    const otherLeg: LegId = this.activeLeg === 'L' ? 'R' : 'L';
    const otherThread = this.threads[otherLeg];
    const origin = getSocketWorldPos(this.robot, this.activeLeg);
    const chosenSpool = this.getSelectedRopeOption();
    const maxLen = chosenSpool?.length ?? PHYSICS.MAX_THREAD_LENGTH;
    const usedSlot = this.selectedRopeIndex ?? 0;

    if (thread.status === 'SHOOTING') {
      thread.shootProgress += dt / PHYSICS.SHOOT_DURATION;
      const t = Math.min(1, thread.shootProgress);
      thread.tipPos.x = origin.x + (thread.anchor.x - origin.x) * t;
      thread.tipPos.y = origin.y + (thread.anchor.y - origin.y) * t;

      if (t >= 1) {
        const spool = chosenSpool ?? buildRopeOption(0, maxLen);

        if (thread.shootHitKind === 'rock') {
          const attachDist = Math.hypot(thread.anchor.x - origin.x, thread.anchor.y - origin.y);
          if (attachDist <= maxLen * 1.18) {
            thread.status = 'ATTACHED';
            thread.restLength = Math.max(PHYSICS.MIN_REST_LENGTH, attachDist);
            thread.targetRestLength = Math.max(
              PHYSICS.MIN_REST_LENGTH,
              attachDist * spool.retractFactor
            );
            thread.springK = spool.springK;
            thread.springDamping = spool.springDamping;
            thread.retractSpeed = spool.retractSpeed;
            thread.thicknessScale = spool.thicknessScale;
            thread.integrity = 1;
            thread.isMerged = false;

            this.renderer.spawnBurst(
              thread.anchor,
              thread.anchorNormal,
              COLORS.ACTIVE_LEG_BRIGHT,
              15,
              2.2,
              6.6
            );
            this.sound.playAttach(attachDist / Math.max(1, maxLen));

            this.activeLeg = otherLeg;
            this.stepsCompleted++;
            this.consumeAndRefillSpool(usedSlot);
            return;
          }
        } else if (thread.shootHitKind === 'hanging_rope') {
          // Catch & fuse with the dangling hanging rope at the exact contact point -> creates a temporary MERGED rope!
          const hIdx = this.hangingRopes.findIndex((r) => r.id === thread.targetHangingRopeId);
          if (hIdx !== -1) {
            const hRope = this.hangingRopes[hIdx];
            this.hangingRopes.splice(hIdx, 1);

            const contactPoint = { ...thread.anchor };
            const dUpper = Math.hypot(
              hRope.anchor.x - contactPoint.x,
              hRope.anchor.y - contactPoint.y
            );
            const dLower = Math.hypot(contactPoint.x - origin.x, contactPoint.y - origin.y);
            const directDist = Math.hypot(hRope.anchor.x - origin.x, hRope.anchor.y - origin.y);
            const mergedRest = Math.max(
              PHYSICS.MIN_REST_LENGTH,
              Math.min(dUpper + dLower, directDist * 1.08)
            );
            const hoistPull = dLower * (1 - spool.retractFactor);

            thread.status = 'ATTACHED';
            thread.anchor = { ...hRope.anchor };
            thread.anchorNormal = { ...hRope.anchorNormal };
            thread.restLength = mergedRest;
            thread.targetRestLength = Math.max(PHYSICS.MIN_REST_LENGTH, mergedRest - hoistPull);
            thread.springK = spool.springK;
            thread.springDamping = spool.springDamping;
            thread.retractSpeed = spool.retractSpeed;
            thread.thicknessScale = Math.max(spool.thicknessScale, hRope.thicknessScale);
            thread.integrity = 1;
            thread.isMerged = true;
            thread.mergeMaxTime = this.difficulty.mergedRopeLife;
            thread.mergeTimer = this.difficulty.mergedRopeLife;

            this.renderer.spawnBurst(contactPoint, { x: 0, y: 1 }, COLORS.MERGED_ROPE, 20, 2.5, 7.6);
            this.sound.playSplice();
            this.showToast(`MERGED ROPE — ${this.difficulty.mergedRopeLife.toFixed(1)}s!`, 'gold');

            this.activeLeg = otherLeg;
            this.stepsCompleted++;
            this.consumeAndRefillSpool(usedSlot);
            return;
          }
        } else if (thread.shootHitKind === 'rope' && otherThread.status === 'ATTACHED') {
          const splicePoint = { ...thread.anchor };
          const lowerDist = Math.hypot(splicePoint.x - origin.x, splicePoint.y - origin.y);
          const upperDist = Math.hypot(
            otherThread.anchor.x - splicePoint.x,
            otherThread.anchor.y - splicePoint.y
          );
          const mergedLen = Math.max(
            PHYSICS.MIN_REST_LENGTH,
            Math.hypot(otherThread.anchor.x - origin.x, otherThread.anchor.y - origin.y)
          );
          const hoistPull = lowerDist * (1 - spool.retractFactor);

          thread.status = 'ATTACHED';
          thread.anchor = { ...otherThread.anchor };
          thread.anchorNormal = { ...otherThread.anchorNormal };
          thread.restLength = Math.max(PHYSICS.MIN_REST_LENGTH, Math.min(mergedLen, upperDist + lowerDist));
          thread.targetRestLength = Math.max(PHYSICS.MIN_REST_LENGTH, thread.restLength - hoistPull);
          thread.springK = spool.springK;
          thread.springDamping = spool.springDamping;
          thread.retractSpeed = spool.retractSpeed;
          thread.thicknessScale = spool.thicknessScale;
          thread.integrity = 1;
          thread.isMerged = true;
          thread.mergeMaxTime = this.difficulty.mergedRopeLife;
          thread.mergeTimer = this.difficulty.mergedRopeLife;

          this.renderer.spawnBurst(splicePoint, { x: 0, y: 1 }, COLORS.MERGED_ROPE, 18, 2.4, 7.2);
          this.sound.playSplice();
          this.showToast(`MERGED TETHER — ${this.difficulty.mergedRopeLife.toFixed(1)}s!`, 'gold');

          this.activeLeg = otherLeg;
          this.stepsCompleted++;
          this.consumeAndRefillSpool(usedSlot);
          return;
        }

        // Missed / target moved out of reach -> rope breaks & belt refills
        this.renderer.spawnBurst(
          thread.anchor,
          thread.anchorNormal,
          COLORS.DANGER_ROPE,
          12,
          2.0,
          5.8
        );
        thread.status = 'DETACHED';
        thread.stretchRatio = 0;
        this.sound.playRopeSnap();
        this.showToast('TETHER BROKE!', 'danger');
        this.consumeAndRefillSpool(usedSlot);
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
      // Advance detached flying rope arrows & dangling hanging ropes
      const arrowEvents = stepArrowsAndHangingRopes(
        this.flyingArrows,
        this.hangingRopes,
        dt,
        () => this.nextHangingRopeId++,
        this.robot.pos.y - 26
      );
      for (const s of arrowEvents.stuck) {
        this.renderer.spawnBurst(
          s.rope.anchor,
          s.rope.anchorNormal,
          COLORS.SUPPORT_LEG,
          14,
          2.0,
          6.0
        );
        this.sound.playAttach(0.5);
      }
      for (const m of arrowEvents.missed) {
        this.renderer.spawnBurst(m.pos, { x: 0, y: -1 }, COLORS.DANGER_ROPE, 10, 1.8, 5.0);
        this.sound.playRopeSnap();
      }

      const { collisions, snaps } = stepPhysics(
        this.robot,
        this.threads,
        chunks,
        dt,
        this.currentSwingInput,
        this.difficulty.fuelBurnRate
      );

      // Handle rope snaps from obstacle abrasion or merged-rope expiration
      for (const snap of snaps) {
        this.sound.playRopeSnap();
        this.renderer.addShake(0.24);
        this.renderer.spawnBurst(
          snap.point,
          { x: 0, y: 1 },
          snap.reason === 'decay' ? COLORS.MERGED_ROPE : COLORS.DANGER_ROPE,
          20,
          2.5,
          8.0
        );
        this.showToast(
          snap.reason === 'decay' ? 'MERGED TETHER DISSOLVED!' : 'TETHER FRAYED & SNAPPED!',
          'danger'
        );

        // If the support leg snapped while activeLeg is still attached, switch activeLeg to the snapped leg so player doesn't drop their only remaining rope!
        if (
          this.phase !== 'TITLE' &&
          snap.legId !== this.activeLeg &&
          this.threads[this.activeLeg].status === 'ATTACHED'
        ) {
          this.activeLeg = snap.legId;
          this.renderRopeCards();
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

    const selectedLen = this.getSelectedRopeLength();
    if (
      selectedLen !== null &&
      (this.phase === 'TWO_LEGS' || this.phase === 'SWINGING' || this.phase === 'ONE_LEG_FREE')
    ) {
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
        selectedLen,
        this.threads,
        this.hangingRopes
      );
    } else {
      this.currentAim = null;
    }

    const previewRadius =
      this.phase === 'SELECT_ROPE' &&
      this.hoveredRopeIndex !== null &&
      this.ropeHand[this.hoveredRopeIndex]
        ? this.ropeHand[this.hoveredRopeIndex].length
        : null;

    // Smoothly interpolate zoom level
    this.currentZoom += (this.targetZoom - this.currentZoom) * (1 - Math.exp(-9 * rawDt));

    const spineAheadX = this.world.sampleSpine(this.robot.pos.y + 5.5 * this.currentZoom).x;

    this.renderer.render(
      this.robot,
      this.threads,
      this.flyingArrows,
      this.hangingRopes,
      this.activeLeg,
      this.phase,
      this.currentAim,
      previewRadius,
      this.currentSwingInput,
      spineAheadX,
      this.currentZoom,
      rawDt,
      this.elapsedTime
    );
  };

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
  }
}
