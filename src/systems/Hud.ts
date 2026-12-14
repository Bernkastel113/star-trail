import type { CelestialState } from '../world/CelestialClock';
import type { InteractionPrompt, PuzzleSummary } from '../puzzles/PuzzleWorld';

export interface HudCallbacks {
  onStartPlay: () => void;
  onResume: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onVolumeChange: (master: number, music: number) => void;
}

/**
 * Restrained Genshin × Outer Wilds Diegetic UI & HUD:
 * - Zero stat cards, zero text-tutorial popups, zero objective checklists!
 * - Top-right: Miniature Celestial Sun/Moon/Tide Dial + Sound & Pause icon buttons
 * - Bottom-center: Subtle icon-only keycap prompt near interactive handles
 * - Center (Gaze Focus ONLY): Delicate translucent golden Astrolabe Reticle that converges smoothly
 *   as Witness-style perspective alignment approaches lock!
 * - Clean Title Screen, Pause/Settings/Controls Drawer, and Zenith Awakening Finale Overlay
 */
export class GameHud {
  private readonly titleOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly endingOverlay: HTMLElement;
  private readonly hudRoot: HTMLElement;
  private readonly dialHand: HTMLElement;
  private readonly dialTideFill: HTMLElement;
  private readonly clockLabel: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly promptKeyEl: HTMLElement;
  private readonly promptTextEl: HTMLElement;
  private readonly gazeReticle: HTMLElement;
  private readonly gazeRingInner: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly beaconDots: Record<string, HTMLElement>;
  private readonly zenithDots: HTMLElement[];

  private toastTimer = 0;

  constructor(private readonly cb: HudCallbacks) {
    this.titleOverlay = document.getElementById('title-overlay')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.endingOverlay = document.getElementById('ending-overlay')!;
    this.hudRoot = document.getElementById('hud')!;
    this.dialHand = document.getElementById('dial-hand')!;
    this.dialTideFill = document.getElementById('dial-tide-fill')!;
    this.clockLabel = document.getElementById('clock-label')!;
    this.promptEl = document.getElementById('interact-prompt')!;
    this.promptKeyEl = document.getElementById('prompt-key')!;
    this.promptTextEl = document.getElementById('prompt-text')!;
    this.gazeReticle = document.getElementById('gaze-reticle')!;
    this.gazeRingInner = document.getElementById('gaze-ring-inner')!;
    this.toastEl = document.getElementById('world-toast')!;
    this.muteBtn = document.getElementById('btn-mute') as HTMLButtonElement;

    this.beaconDots = {
      east: document.getElementById('dot-east')!,
      southwest: document.getElementById('dot-sw')!,
      northwest: document.getElementById('dot-nw')!,
      north: document.getElementById('dot-north')!,
    };
    this.zenithDots = [
      document.getElementById('z-dot-1')!,
      document.getElementById('z-dot-2')!,
      document.getElementById('z-dot-3')!,
    ];

    document.getElementById('btn-start')?.addEventListener('click', () => this.cb.onStartPlay());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.cb.onResume());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.cb.onRestart());
    document.getElementById('btn-ending-continue')?.addEventListener('click', () => this.hideEnding());
    document.getElementById('btn-ending-restart')?.addEventListener('click', () => this.cb.onRestart());
    document.getElementById('btn-pause')?.addEventListener('click', () => this.cb.onResume());
    this.muteBtn?.addEventListener('click', () => this.cb.onToggleMute());

    const masterSlider = document.getElementById('vol-master') as HTMLInputElement | null;
    const musicSlider = document.getElementById('vol-music') as HTMLInputElement | null;
    const syncVol = () => {
      this.cb.onVolumeChange(Number(masterSlider?.value ?? 78) / 100, Number(musicSlider?.value ?? 72) / 100);
    };
    masterSlider?.addEventListener('input', syncVol);
    musicSlider?.addEventListener('input', syncVol);
  }

  public setMode(mode: 'title' | 'play' | 'pause' | 'ending'): void {
    this.titleOverlay.classList.toggle('hidden', mode !== 'title');
    this.pauseOverlay.classList.toggle('hidden', mode !== 'pause');
    this.endingOverlay.classList.toggle('hidden', mode !== 'ending');
    this.hudRoot.classList.toggle('hidden', mode === 'title');
  }

  public hideEnding(): void {
    this.endingOverlay.classList.add('hidden');
  }

  public setMutedVisual(muted: boolean): void {
    this.muteBtn.textContent = muted ? '🔇' : '♪';
    this.muteBtn.setAttribute('aria-pressed', String(muted));
  }

  public showBanner(title: string, duration = 3.2): void {
    this.toastEl.textContent = title;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
  }

  public update(
    delta: number,
    celestial: CelestialState,
    summary: PuzzleSummary,
    prompt: InteractionPrompt | null,
    isGazing: boolean,
    isScrubbing: boolean,
  ): void {
    // 1. Miniature Celestial Sun/Moon/Tide Dial
    const deg = celestial.timeOfDay * 360 - 180;
    this.dialHand.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    this.dialTideFill.style.height = `${Math.round(celestial.tideFactor * 100)}%`;
    this.clockLabel.textContent = celestial.clockLabel;
    this.hudRoot.classList.toggle('scrubbing', isScrubbing);

    // 2. Subtle Constellation Signet Dots (reflecting world physical state without checklist text!)
    for (const key of ['east', 'southwest', 'northwest', 'north'] as const) {
      this.beaconDots[key]?.classList.toggle('lit', summary.beacons[key]);
    }
    this.zenithDots[0]?.classList.toggle('lit', summary.zenith.pillar1Sun || summary.zenith.ringsHarmonized);
    this.zenithDots[1]?.classList.toggle('lit', summary.zenith.pillar2Shadow || summary.zenith.ringsHarmonized);
    this.zenithDots[2]?.classList.toggle('lit', summary.zenith.pillar3Pipe || summary.zenith.ringsHarmonized);

    // 3. Diegetic Bottom Keycap Affordance
    if (prompt) {
      this.promptKeyEl.textContent = prompt.key;
      this.promptTextEl.textContent = prompt.label;
      this.promptEl.classList.add('visible');
    } else {
      this.promptEl.classList.remove('visible');
    }

    // 4. Witness Star-Gaze Astrolabe Reticle (converges smoothly as alignment locks in!)
    const score = summary.activeAlignmentScore;
    const showReticle = isGazing || score > 0.35;
    this.gazeReticle.classList.toggle('visible', showReticle);
    this.gazeReticle.classList.toggle('locked', score >= 0.72);
    const scale = 1.45 - Math.min(1, score) * 0.52;
    this.gazeRingInner.style.transform = `scale(${scale.toFixed(3)}) rotate(${(score * 90).toFixed(1)}deg)`;

    // 5. Ephemeral Poetic Discovery Toast
    if (this.toastTimer > 0) {
      this.toastTimer -= delta;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }
  }
}
