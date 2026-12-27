import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { coinBandLabels, isDefaultCoinLook, MAX_COIN_BAND, MAX_COIN_BANDS, type CoinBand } from "../../model/coins";
import { isSectionOpen } from "../../model/layoutPrefs";
import { IntInput } from "../controls/Inputs";
import { ItemButtons } from "../controls/ItemButtons";
import { Row } from "../controls/Panel";
import { Section } from "../controls/Section";
import { SpritePicker, SpriteThumb } from "../controls/SpritePicker";
import base from "../../styles/base.module.css";

/** The sprites coin piles draw, by amount (Project.coins): bands as in the Fluids panel, then one for anything above them. */
export default function CoinsPanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const look = store.coins;
  const { bands, lots } = look;
  const names = atlas?.spriteNames ?? [];
  const labels = coinBandLabels(bands);
  const last = bands[bands.length - 1];
  const set = (next: CoinBand[]) => store.setCoins({ bands: next, lots });
  const setBand = (i: number, patch: Partial<CoinBand>) => set(bands.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  // Moving a band swaps its sprite with its neighbour's; the amounts stay in place.
  const swap = (i: number, j: number) => set(bands.map((b, k) => ({ ...b, sprite: bands[k === i ? j : k === j ? i : k].sprite })));
  const missing = atlas ? [...new Set([...bands.map((b) => b.sprite), lots])].filter((n) => !atlas.packed.getByName(n)) : [];
  const full = bands.length >= MAX_COIN_BANDS || last?.upTo === MAX_COIN_BAND;

  return (
    <Section
      title="Coins" summary={bands.length + 1} open={isSectionOpen(store.layout, "project.coins")} onToggle={(open) => store.setSectionOpen("project.coins", open)}
      extra={<button disabled={isDefaultCoinLook(look)} onClick={() => store.setCoins(null)} title="Back to the item sheet's coin sprites">Reset</button>}
    >
      {bands.map((b, i) => (
        <div key={i} className={base.fxEntry}>
          <div className={base.row}>
            <SpriteThumb atlas={atlas} name={b.sprite} size={24} />
            <b>Band {i + 1}</b>
            <span className={`${base.grow} ${base.muted}`}>{labels[i]} gp</span>
            <ItemButtons
              up={{ title: "Move up (swaps the sprites; the amounts stay)", disabled: i === 0, onClick: () => swap(i, i - 1) }}
              down={{ title: "Move down (swaps the sprites; the amounts stay)", disabled: i === bands.length - 1, onClick: () => swap(i, i + 1) }}
              remove={{ title: "Remove band", onClick: () => set(bands.filter((_, k) => k !== i)) }}
            />
          </div>
          <Row label="Up to (gp)" title="The most coins that draw this sprite">
            <IntInput value={b.upTo} min={i > 0 ? bands[i - 1].upTo + 1 : 1} max={i + 1 < bands.length ? bands[i + 1].upTo - 1 : MAX_COIN_BAND} onChange={(upTo) => setBand(i, { upTo })} />
          </Row>
          <Row label="Sprite">
            <SpritePicker store={store} atlas={atlas} names={names} value={b.sprite} title={`Coins, ${labels[i]} gp`} onChange={(sprite) => { if (sprite) setBand(i, { sprite }); }} />
          </Row>
        </div>
      ))}
      <button disabled={full} onClick={() => set([...bands, { upTo: last ? Math.min(MAX_COIN_BAND, last.upTo * 2) : 10, sprite: lots }])} title={`Add a band above the last one (at most ${MAX_COIN_BANDS})`}>Add band</button>
      <div className={base.fxEntry}>
        <div className={base.row}>
          <SpriteThumb atlas={atlas} name={lots} size={24} />
          <b>A lot of coins</b>
          <span className={`${base.grow} ${base.muted}`}>{last ? `more than ${last.upTo} gp` : "any amount"}</span>
        </div>
        <Row label="Sprite">
          <SpritePicker store={store} atlas={atlas} names={names} value={lots} title="A lot of coins" onChange={(sprite) => { if (sprite) store.setCoins({ bands, lots: sprite }); }} />
        </Row>
      </div>
      {missing.length > 0 && <div className={base.warn}>⚠ Not in the loaded art, so the coin placeholder shows: {missing.join(", ")}</div>}
      <div className={base.help}>
        What a pile of coins looks like, by amount: placed, spilled or dropped, and in the pack. A placed pile with its own Sprite keeps that. Not part of undo.
      </div>
    </Section>
  );
}
