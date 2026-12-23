import type { ReactNode } from "react";
import base from "../../styles/base.module.css";

export function Panel({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className={base.panel}>
      <div className={base.panelHead}>
        <span className={base.grow}>{title}</span>
        {extra}
      </div>
      <div className={base.panelBody}>{children}</div>
    </div>
  );
}

export function Row({ label, children, title, extra }: { label: string; children: ReactNode; title?: string; extra?: ReactNode }) {
  return (
    <div className={base.row} title={title}>
      <label>{label}</label>
      {children}
      {extra}
    </div>
  );
}
