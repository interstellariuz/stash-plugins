/**
 * Plugin settings (inzVideoplayer.yml) and the values in effect. Read live and
 * written back through shared/config.ts, by index.ts.
 */

export const PLUGIN_ID = "inzVideoplayer";

export interface Settings {
  /** mobile: entering fullscreen locks the orientation the screen is in */
  keepOrientation: boolean;
  /** mobile: every scene opens in crop; the fit button changes the current scene only */
  cropOnMobile: boolean;
  /** the sprite's picture over the video while swiping to seek */
  seekPreview: boolean;
}

// On by default. Stash shows an unset BOOLEAN as off, so missingDefaults()
// gives the values to write once, which makes its checkboxes agree.
const DEFAULT_ON = ["keepOrientation", "cropOnMobile", "seekPreview"] as const;

function flag(raw: Record<string, unknown>, name: string, fallback: boolean): boolean {
  return typeof raw[name] === "boolean" ? (raw[name] as boolean) : fallback;
}

/** The default-on settings never set yet, with the value they take. */
export function missingDefaults(raw: Record<string, unknown>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const name of DEFAULT_ON) if (typeof raw[name] !== "boolean") out[name] = true;
  return out;
}

export function parseSettings(raw: Record<string, unknown>): Settings {
  return {
    keepOrientation: flag(raw, "keepOrientation", true),
    cropOnMobile: flag(raw, "cropOnMobile", true),
    seekPreview: flag(raw, "seekPreview", true),
  };
}
