/// <reference types="vite/client" />
import type { DesktopApi } from '../../shared/types.ts';

declare global {
  interface Window {
    eniloop: DesktopApi;
  }
}

export {};
