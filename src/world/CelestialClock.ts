import * as THREE from 'three';

export interface CelestialState {
  /** Normalized day progress in [0, 1): 0.0 = midnight, 0.25 = dawn, 0.5 = noon, 0.75 = dusk */
  timeOfDay: number;
  /** Formatted HH:MM string for diegetic compass tooltip / debug */
  clockLabel: string;
  /** Direction vector pointing FROM origin TOWARD the sun (unit length) */
  sunDirection: THREE.Vector3;
  /** Direction vector pointing FROM origin TOWARD the moon (unit length) */
  moonDirection: THREE.Vector3;
  /** Sun elevation angle in degrees (-90 to +90) */
  sunElevationDeg: number;
  /** True when sun elevation >= 4.0 deg (matches renderer cutoff strictly!) */
  hasDirectSun: boolean;
  /** Smooth 0..1 daylight strength factor */
  sunStrength: number;
  /** Smooth 0..1 night/star visibility factor (stars visible at dusk & night) */
  starVisibility: number;
  /** Real ocean tide elevation in meters: 0.0m (Midday Low Tide) to +2.4m (Midnight High Tide) */
  tideHeight: number;
  /** Normalized tide factor 0..1 */
  tideFactor: number;
  /** Warm directional sunlight color */
  sunColor: THREE.Color;
  /** Cool ambient sky hemisphere color */
  skyColor: THREE.Color;
  /** Ground bounce hemisphere color */
  groundColor: THREE.Color;
  /** Horizon mist / fog color */
  fogColor: THREE.Color;
  /** Zenith sky dome color */
  zenithColor: THREE.Color;
  /** Horizon sky dome color */
  horizonColor: THREE.Color;
}

export const TIDE_MIN_Y = 0.0;
export const TIDE_MAX_Y = 2.4;
export const SUN_CUTOFF_ELEVATION_DEG = 4.0;

/**
 * CelestialClock governs Sun orbit, Moon orbit, Tide height, and Genshin-inspired
 * atmospheric color palettes from a single deterministic timeOfDay in [0, 1).
 *
 * Initial timeOfDay = 0.43 (~10:20 AM): bright, sunlit morning at low tide so every
 * Teach puzzle works immediately on first arrival, while natural drift is ultra-gentle
 * (24 minutes per full cycle) and holding `T` smoothly accelerates time to scrub sun/tide.
 */
export class CelestialClock {
  /** Start at crisp mid-morning (~10:20 AM) */
  public timeOfDay = 0.43;
  /** Very gentle natural drift (~1 cycle per 24 real minutes) */
  public naturalSpeed = 1 / 1440;
  /** Fast, readable scrub speed when player holds `T` (~1 full cycle in 9 seconds) */
  public scrubSpeed = 1 / 9.0;
  public isScrubbing = false;

  public readonly state: CelestialState = {
    timeOfDay: 0.43,
    clockLabel: '10:20',
    sunDirection: new THREE.Vector3(0.4, 0.85, 0.3).normalize(),
    moonDirection: new THREE.Vector3(-0.4, -0.85, -0.3).normalize(),
    sunElevationDeg: 58,
    hasDirectSun: true,
    sunStrength: 1,
    starVisibility: 0,
    tideHeight: 0.15,
    tideFactor: 0.06,
    sunColor: new THREE.Color('#fff4dc'),
    skyColor: new THREE.Color('#8cd3ff'),
    groundColor: new THREE.Color('#6f8b6d'),
    fogColor: new THREE.Color('#c8e8f8'),
    zenithColor: new THREE.Color('#2d7de0'),
    horizonColor: new THREE.Color('#bce9ff'),
  };

  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();

  constructor(initialTime = 0.43) {
    this.timeOfDay = ((initialTime % 1) + 1) % 1;
    this.recompute();
  }

  public setTime(normalizedTime: number): void {
    this.timeOfDay = ((normalizedTime % 1) + 1) % 1;
    this.recompute();
  }

  public update(deltaSeconds: number, scrubbing: boolean): void {
    this.isScrubbing = scrubbing;
    const rate = scrubbing ? this.scrubSpeed : this.naturalSpeed;
    this.timeOfDay = (this.timeOfDay + deltaSeconds * rate) % 1;
    if (this.timeOfDay < 0) this.timeOfDay += 1;
    this.recompute();
  }

  private recompute(): void {
    const t = this.timeOfDay;
    const s = this.state;
    s.timeOfDay = t;

    const totalMinutes = Math.floor(t * 24 * 60);
    const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    s.clockLabel = `${hh}:${mm}`;

    // Solar orbital arc:
    // t = 0.25 (06:00) -> East (+X), rising
    // t = 0.50 (12:00) -> High South (+Z slightly so shadows fall North/Northwest nicely!)
    // t = 0.75 (18:00) -> West (-X), setting (casting long shadows East-Southeast along East Terraces brass channel!)
    // t = 0.00 (00:00) -> Below horizon, Moon at zenith!
    const angle = (t - 0.25) * Math.PI * 2; // 0 at dawn, PI/2 at noon, PI at dusk
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);

    // Slight southern tilt (24 deg) so midday shadows project gracefully northward &
    // golden-hour sunset (-X, +Z_south) casts dramatic long shadows toward East/Northeast
    const tiltRad = THREE.MathUtils.degToRad(24);
    const sx = cosA;
    const sy = sinA * Math.cos(tiltRad);
    const sz = Math.sin(tiltRad) * Math.max(0.25, Math.abs(sinA) * 0.9 + 0.25);

    s.sunDirection.set(sx, sy, sz).normalize();
    s.moonDirection.set(-sx, -sy, -sz * 0.6).normalize();

    s.sunElevationDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(s.sunDirection.y, -1, 1)));
    s.hasDirectSun = s.sunElevationDeg >= SUN_CUTOFF_ELEVATION_DEG;
    s.sunStrength = THREE.MathUtils.smoothstep(s.sunElevationDeg, 2.0, 22.0);

    // Stars begin shimmering during golden twilight (< 16 deg) and shine fully at night!
    s.starVisibility = 1.0 - THREE.MathUtils.smoothstep(s.sunElevationDeg, -4.0, 18.0);

    // Tide follows Moon elevation! Noon (t=0.5) => Low Tide (0.0m), Midnight (t=0.0) => High Tide (+2.4m)
    const tideFactor = 0.5 + 0.5 * Math.cos(t * Math.PI * 2);
    s.tideFactor = tideFactor;
    s.tideHeight = THREE.MathUtils.lerp(TIDE_MIN_Y, TIDE_MAX_Y, tideFactor);

    this.updateAtmosphericPalette(s.sunElevationDeg);
  }

  private updateAtmosphericPalette(elev: number): void {
    const s = this.state;

    // Keyframed Genshin-inspired bright, vivid, painterly palettes:
    // Night (elev <= -8), Golden Hour/Dawn-Dusk (elev ~ 6), Bright Noon (elev >= 38)
    const nightFactor = 1.0 - THREE.MathUtils.smoothstep(elev, -10, 4);
    const goldenFactor =
      THREE.MathUtils.smoothstep(elev, -6, 6) * (1.0 - THREE.MathUtils.smoothstep(elev, 10, 32));
    const dayFactor = THREE.MathUtils.smoothstep(elev, 12, 36);

    // Normalize weights
    const sum = Math.max(0.0001, nightFactor + goldenFactor + dayFactor);
    const wN = nightFactor / sum;
    const wG = goldenFactor / sum;
    const wD = dayFactor / sum;

    this.blend3(s.zenithColor, '#0d1a3d', '#3a62b5', '#2a84e8', wN, wG, wD);
    this.blend3(s.horizonColor, '#1f3666', '#ffb47d', '#bfeaff', wN, wG, wD);
    this.blend3(s.fogColor, '#1c3159', '#f7be95', '#cdecf9', wN, wG, wD);
    this.blend3(s.sunColor, '#93b9ff', '#ffbb73', '#fff7e6', wN, wG, wD);
    this.blend3(s.skyColor, '#4e6db3', '#ffd2a6', '#a4dcff', wN, wG, wD);
    this.blend3(s.groundColor, '#273654', '#7a655e', '#6f9174', wN, wG, wD);
  }

  private blend3(
    out: THREE.Color,
    cNight: string,
    cGolden: string,
    cDay: string,
    wN: number,
    wG: number,
    wD: number,
  ): void {
    this.tmpA.set(cNight);
    this.tmpB.set(cGolden);
    out.set(cDay).multiplyScalar(wD);
    out.r += this.tmpA.r * wN + this.tmpB.r * wG;
    out.g += this.tmpA.g * wN + this.tmpB.g * wG;
    out.b += this.tmpA.b * wN + this.tmpB.b * wG;
  }
}
