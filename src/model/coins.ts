/**
 * The sprites coin piles and coin slots draw, by amount (Project.coins): ascending bands, each up to a
 * number of gp, and one sprite for any amount above the last band. Project-wide. Pure.
 */

/** Piles of at most `upTo` gp (and more than the band before) draw `sprite`. */
export interface CoinBand {
  /** Whole gp, 1..MAX_COIN_BAND. */
  upTo: number;
  /** An atlas sprite name. */
  sprite: string;
}

export interface CoinLook {
  /** 0..MAX_COIN_BANDS bands, ascending by upTo, no two alike. */
  bands: CoinBand[];
  /** A lot of coins: more than the last band's upTo (every amount when there are no bands). */
  lots: string;
}

export const MAX_COIN_BANDS = 8;
/** The most gp a placed pile can hold (MAX_PLACED_GOLD). */
export const MAX_COIN_BAND = 100000;

/** The item sheet's coin frames (thresholds from the frame names' gp prefixes). */
export const DEFAULT_COIN_LOOK: Readonly<CoinLook> = {
  bands: [
    { upTo: 29, sprite: "items/0010 gold coin" },
    { upTo: 79, sprite: "items/0030 few gold coins" },
    { upTo: 249, sprite: "items/0080 some gold coins" },
    { upTo: 599, sprite: "items/0250 lots of gold coins" },
  ],
  lots: "items/0600 pile of gold coins",
};

/** The sprite for a pile of `gp` coins. */
export function coinSprite(gp: number, look: Readonly<CoinLook> = DEFAULT_COIN_LOOK): string {
  return look.bands.find((b) => gp <= b.upTo)?.sprite ?? look.lots;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nameOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A coin look cleaned: malformed bands and repeated amounts (the first kept) dropped, sorted, cut to MAX_COIN_BANDS. A missing part is the default one. */
export function normaliseCoinLook(raw: unknown): CoinLook {
  const r = isPlain(raw) ? raw : {};
  const bands: CoinBand[] = [];
  for (const b of (Array.isArray(r.bands) ? r.bands : DEFAULT_COIN_LOOK.bands) as unknown[]) {
    if (!isPlain(b) || typeof b.upTo !== "number" || !Number.isFinite(b.upTo) || !nameOf(b.sprite)) continue;
    const upTo = Math.max(1, Math.min(MAX_COIN_BAND, Math.round(b.upTo)));
    if (!bands.some((k) => k.upTo === upTo)) bands.push({ upTo, sprite: nameOf(b.sprite) });
  }
  bands.sort((a, b) => a.upTo - b.upTo);
  return { bands: bands.slice(0, MAX_COIN_BANDS), lots: nameOf(r.lots) || DEFAULT_COIN_LOOK.lots };
}

/** True for the default look (so Project.coins can stay absent). */
export const isDefaultCoinLook = (look: CoinLook): boolean => JSON.stringify(look) === JSON.stringify(normaliseCoinLook(undefined));

/** The gp each band covers: "1–29", "30–79". */
export const coinBandLabels = (bands: readonly CoinBand[]): string[] =>
  bands.map((b, i) => {
    const from = i > 0 ? bands[i - 1].upTo + 1 : 1;
    return from >= b.upTo ? `${b.upTo}` : `${from}–${b.upTo}`;
  });
