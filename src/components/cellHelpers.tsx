import styles from "./CellDetailsModal.module.css";

export function computeRegionRect(
  data: Uint8Array,
  W: number,
  H: number,
  id: number,
): { x: number; y: number; w: number; h: number } | null {
  let minX = W,
    maxX = -1,
    minZ = H,
    maxZ = -1;
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      if (data[z * W + x] === id) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minZ, w: maxX - minX + 1, h: maxZ - minZ + 1 };
}

export const OFFSET_NEUTRAL = 128;
export const OFFSET_STEP_MIN = -127;
export const OFFSET_STEP_MAX = 127;

export interface SliderRowProps {
  label: string;
  steps: number;
  isPit?: boolean;
  isSky?: boolean;
  onChange: (steps: number) => void;
  onPitToggle?: () => void;
  onSkyToggle?: () => void;
}

export function SliderRow({
  label,
  steps,
  isPit,
  isSky,
  onChange,
  onPitToggle,
  onSkyToggle,
}: SliderRowProps) {
  return (
    <div className={styles.sliderRow}>
      <span className={styles.sliderLabel}>{label}</span>
      <input
        type="range"
        min={OFFSET_STEP_MIN}
        max={OFFSET_STEP_MAX}
        step={1}
        value={isPit ? OFFSET_STEP_MIN : isSky ? OFFSET_STEP_MAX : steps}
        disabled={isPit || isSky}
        onChange={(e) => onChange(Number(e.target.value))}
        className={styles.slider}
      />
      {isPit ? (
        <span className={styles.sliderValuePit}>pit</span>
      ) : isSky ? (
        <span className={styles.sliderValuePit}>sky</span>
      ) : (
        <span className={styles.sliderValue}>
          {steps > 0 ? `+${steps}` : steps}
        </span>
      )}
      {onPitToggle && (
        <button
          onClick={onPitToggle}
          title={isPit ? "Remove pit" : "Set as pit"}
          className={`${styles.pitBtn} ${isPit ? styles.pitBtnActive : styles.pitBtnInactive}`}
        >
          pit
        </button>
      )}
      {onSkyToggle && (
        <button
          onClick={onSkyToggle}
          title={isSky ? "Remove sky" : "Set as sky"}
          className={`${styles.pitBtn} ${isSky ? styles.pitBtnActive : styles.pitBtnInactive}`}
        >
          sky
        </button>
      )}
    </div>
  );
}
