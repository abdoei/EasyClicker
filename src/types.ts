export type ClickSpacing = 'instant' | 'evenly';
export type InstantClickTarget = 'all' | 'beginning' | 'middle' | 'end';

export interface ClickItem {
  id: string;
  type: string;
  matchType: string;
  selector: string;
  customName?: string;
  targetText?: string;
  matchPattern: string;
  interval?: string;
  enabled: boolean;
  nthIndex?: number;
  spacing?: ClickSpacing;
  instantTarget?: InstantClickTarget;
  jitter?: boolean;
}

export interface Preset {
  id: string;
  name: string;
  items: ClickItem[];
  runMode?: string;
  matchPattern?: string;
}

export interface StorageData {
  items: ClickItem[];
  presets: Preset[];
  currentPresetId: string;
  isRunning: boolean;
  interval: string;
  startTime: number;
  autoStart: boolean;
  filterDomain: boolean;
  runMode: string;
  overlayDomains: Record<string, boolean>;
  activeSequenceItemId: string | null;
  activeSequenceItemStart: number;
  overlayPositions: Record<string, { x: number; y: number }>;
  globalJitter: boolean;
}

export interface DraftItem {
  type: string;
  matchType: string;
  customName: string;
  targetText: string;
  matchPattern: string;
  interval: string;
  editId: string;
  nthIndex?: number;
  spacing?: ClickSpacing;
  instantTarget?: InstantClickTarget;
  jitter?: boolean;
}
