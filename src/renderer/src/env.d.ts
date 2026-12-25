/// <reference types="vite/client" />
import type { VNoteApi } from '../../shared/api';

declare global {
  interface Window {
    vnote: VNoteApi;
    __VNOTE_DEMO_SPEED__?: number;
  }
}

export {};
