import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SHOT_DIR = join(process.cwd(), 'artifacts', 'screenshots');

test.describe('Star Trail — Visual & Knowledge-Lock E2E Verification', () => {
  test('renders Genshin-style island, passes physics parity, and completes 0:00 Zenith Knowledge-Lock', async ({
    page,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.locator('#game-canvas')).toBeVisible();
    await page.waitForFunction(() => Boolean(window.__THREE_GAME_DIAGNOSTICS__?.ready), { timeout: 20_000 });
    await page.waitForTimeout(450);

    // 1. Capture Scenic Opening Title Vista
    await page.screenshot({ path: join(SHOT_DIR, '01-title-vista.png') });

    // Start gameplay!
    await page.click('#btn-start');
    await page.waitForTimeout(450);

    // Verify 100% Rapier3D trimesh vs visual terrain parity (< 50mm across island test grid!)
    const initDiag = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!);
    expect(initDiag.mode).toBe('play');
    expect(initDiag.physics.parityMaxErrMm).toBeLessThan(50);

    // 2. Capture Gameplay Opening Third-Person View overlooking Zenith Sanctuary
    await page.screenshot({ path: join(SHOT_DIR, '02-opening-overlook.png') });

    // Verify real WASD third-person walking moves character forward smoothly
    const zBefore = initDiag.player.position.z;
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(550);
    await page.keyboard.up('KeyW');
    const zAfter = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!.player.position.z);
    expect(zAfter).toBeLessThan(zBefore - 1.0);

    // 3. Close-up portrait shot of Anime Heroine Protagonist (front 3/4 sunlit view!)
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setPlayerPose(0, 9.6, 51, Math.PI - 0.32, 0.06);
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(SHOT_DIR, '03-hero-closeup.png') });

    // 4. Scenic shot of East Sunlit Terraces (Mirrors, Shadow-Lotus pair & Obelisk)
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setPlayerPose(36, 8.8, 14, -0.52, 0.22);
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(SHOT_DIR, '04-east-terraces.png') });

    // 5. Scenic shot of North Gallery Mirror Water Dish (real 512px Planar Reflection!)
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setPlayerPose(10, 15.6, -39.2, 0, 0.24);
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOT_DIR, '05-north-mirror-dish.png') });

    // 6. Golden Dusk / Starlight Tide Shot (open vista over Jade Lagoon & Moonlit High Tide!)
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setTimeOfDay(0.92); // Starry Moonlit High Tide!
      h.setPlayerPose(-24, 7.6, -30, 0.42, 0.2);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(SHOT_DIR, '06-starry-high-tide.png') });

    // =========================================================================
    // 7. STRICT 0:00 KNOWLEDGE-LOCK PROOF — BEAT ZENITH SANCTUARY WITH ZERO BEACONS!
    // Proves zero state locks, real daytime optics, Pumice shading, Basalt Archimedes
    // water rise in the isolated circular pool, Mirror-2 Obsidian Vent, & Star-Gaze Win!
    // =========================================================================
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setTimeOfDay(0.43); // Bright 10:20 AM Low Tide!
      h.setPlayerPose(2.5, 1.95, -3.8, -0.5, 0.2);
    });
    await page.waitForTimeout(500);
    // Verify Pillar 2 (Shadow-Lotus on sunlit South Apron) starts CLOSED in harsh sun!
    const beforeShade = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!.puzzles.zenith.pillar2Shadow);
    expect(beforeShade).toBe(false);

    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      // Step A: Aim Mirror 1 (-7.2, 1.95, 12.6) -> Zenith Pillar 1 Sun-Amber (-5.2, 1.95, -4.2)
      h.setMechanismYaw('m-zenith-1', Math.atan2(-5.2 - -7.2, -4.2 - 12.6));
      // Step B: Place Zenith Pumice on sunlit side of Pillar 2 Shadow-Lotus (0, 1.95, 14.0) to cast shade!
      // At t=0.43, sunDir ≈ (+0.415, +0.806, +0.422) -> offset (+0.42, 0, +0.42) casts crisp shade onto lotus!
      h.placeProp('zenith-pumice', 0.42, 2.75, 14.42);
      // Step C: Drop heavy Zenith Basalt into Isolated Tidal Rock Pool (5.0, 0.2, -3.8) -> Archimedes rise!
      h.placeProp('zenith-basalt', 5.65, 1.25, -3.8);
      // Step D: Aim Mirror 2 (13.6, 1.95, 3.2) -> Shaded Center Obsidian Vent (0, 1.95, 0)!
      h.setMechanismYaw('m-zenith-2', Math.atan2(0 - 13.6, 0 - 3.2));
      h.setPlayerPose(2.4, 1.95, -3.4, -0.85, 0.2);
    });

    // Wait ~1.5s for real Rapier gravity drop, Archimedes water rise, Sun-Amber charge, Lotus bloom & Vent heat!
    await page.waitForTimeout(1600);

    // Strike Pillar 3 Resonance Pipe (`F`) now that Archimedes raised the water to A5!
    await page.evaluate(() => {
      window.__THREE_GAME_TEST_HOOKS__!.triggerChime();
    });
    await page.waitForTimeout(400);

    const zenithDiag = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!);
    await page.screenshot({ path: join(SHOT_DIR, '07-zenith-harmonized.png') });

    expect(zenithDiag.puzzles.beacons.east).toBe(false); // ZERO external beacons needed!
    expect(zenithDiag.puzzles.zenith.pillar1Sun).toBe(true);
    expect(zenithDiag.puzzles.zenith.pillar2Shadow).toBe(true);
    expect(zenithDiag.puzzles.zenith.poolWaterY).toBeGreaterThan(1.55); // Real Archimedes displacement!
    expect(zenithDiag.puzzles.zenith.pillar3Pipe).toBe(true);
    expect(zenithDiag.puzzles.zenith.ventLit).toBe(true);
    expect(zenithDiag.puzzles.zenith.ringsHarmonized).toBe(true);

    // Step E: Ascend to 2nd-floor North Sighting Oculus, enter Star-Gaze Focus looking North at Grand Arch & Polaris!
    await page.evaluate(() => {
      const h = window.__THREE_GAME_TEST_HOOKS__!;
      h.setPlayerPose(0, 11.2, -7.2, 0, -0.295); // Exact upward angle (-17 deg) to Grand North Arch Crown & Polaris!
      h.setGaze(true);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(SHOT_DIR, '08-zenith-gaze-align.png') });

    await page.evaluate(() => {
      window.__THREE_GAME_TEST_HOOKS__!.triggerChime();
    });
    await page.waitForTimeout(500);

    const finalDiag = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__!);
    expect(finalDiag.puzzles.zenith.awakened).toBe(true);
    expect(finalDiag.mode).toBe('ending');
    await page.screenshot({ path: join(SHOT_DIR, '09-zenith-awakened.png') });

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
