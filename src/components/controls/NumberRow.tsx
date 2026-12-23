import type { ComponentProps, ReactNode } from "react";
import { Row } from "./Panel";
import { IntInput } from "./Inputs";
import base from "../../styles/base.module.css";

/** A labelled whole-number box with its unit after it ("cells", "ms"). */
export function NumberRow({ label, title, unit, ...input }: { label: string; title?: string; unit: ReactNode } & ComponentProps<typeof IntInput>) {
  return (
    <Row label={label} title={title}>
      <IntInput {...input} />
      <span className={base.muted}>{unit}</span>
    </Row>
  );
}
