/// <reference types="vite/client" />

import type { PuzzleSummary } from './puzzles/PuzzleWorld';

export interface GameDiagnostics {
  ready: boolean;
  frame: number;
  mode: 'title' | 'play' | 'pause' | 'ending';
  timeOfDay: number;
  tideHeight: number;
  player: {
    position: { x: number; y: number; z: number };
    facingYaw: number;
    grounded: boolean;
    gliding: boolean;
    carrying: string | null;
    operatingMechanism: string | null;
  };
  camera: {
    position: { x: number; y: number; z: number };
    yaw: number;
    pitch: number;
  };
  physics: { bodies: number; colliders: number; parityMaxErrMm: number };
  puzzles: PuzzleSummary;
}

export interface GameTestHooks {
  startPlay: () => void;
  setPlayerPose: (x: number, y: number, z: number, camYaw?: number, camPitch?: number) => void;
  setTimeOfDay: (t: number) => void;
  setMechanismYaw: (id: string, yaw: number) => void;
  placeProp: (id: string, x: number, y: number, z: number) => void;
  triggerChime: () => void;
  setGaze: (on: boolean) => void;
  getDiagnostics: () => GameDiagnostics;
}

declare global {
  interface Window {
    __THREE_GAME_DIAGNOSTICS__?: GameDiagnostics;
    __THREE_GAME_TEST_HOOKS__?: GameTestHooks;
  }
}
