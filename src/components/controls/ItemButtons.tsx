import base from "../../styles/base.module.css";
import styles from "../../styles/controls.module.css";

interface ItemButton { onClick: () => void; title: string; disabled?: boolean }

/**
 * The ▲ ▼ ✕ buttons after a list entry; an undefined one isn't drawn. It knows nothing about order: ▲
 * means later in the array for the brush's layers and earlier elsewhere, so the caller passes the right handler.
 */
export function ItemButtons({ up, down, remove, mini }: { up?: ItemButton; down?: ItemButton; remove?: ItemButton; mini?: boolean }) {
  const button = (b: ItemButton | undefined, glyph: string) => b && (
    <button className={`${styles.itemBtn} ${mini ? base.miniBtn : ""}`} title={b.title} aria-label={b.title} disabled={b.disabled} onClick={b.onClick}>{glyph}</button>
  );
  return <>{button(up, "▲")}{button(down, "▼")}{button(remove, "✕")}</>;
}
