/** Shapes shared by every Wiki page. */
import type { PreviewKit } from './previewKit';

export type WikiSection = 'sliders' | 'presets' | 'features' | 'tools';

export interface WikiGroup {
  id: string;
  section: WikiSection;
  label: string;
  accent: string;
  intro: string;
}

export interface WikiSetting {
  label: string;
  value: string;
  /** Numeric settings: drawn as a small range bar with the default marked. */
  range?: { min: number; max: number; def: number; unit?: string };
}

export interface WikiEntry {
  id: string;
  name: string;
  group: string;
  summary: string;
  goodFor: string;
  settings: WikiSetting[];
  settingsTitle: string;
  keywords: string[];
  related: string[];
  /** The tools, panels and menu commands it is about, for the check that every one has a page (entries/workspace.ts). */
  covers?: string[];
  /** Something you use by hand: without a preview for that reason, not because an AI makes the result. */
  byHand?: boolean;
  /** What the "after" side shows. */
  previewNote: string;
  /** The "after" is an illustration of the idea, not this exact feature's output (AI features). */
  illustration?: boolean;
  /** Set when there is no before/after: says why (e.g. the result depends on a prompt). */
  noPreview?: string;
  /** Optional damaged "before" (e.g. blurred for Deblur); the after is rendered from it. */
  before?: (src: ImageData) => ImageData;
  /** Fine-detail effect: the preview opens on a close-up so the change is visible. */
  closeUp?: boolean;
  render?: (src: ImageData, kit: PreviewKit) => ImageData | Promise<ImageData>;
  useLabel: string;
  use: () => void;
}
