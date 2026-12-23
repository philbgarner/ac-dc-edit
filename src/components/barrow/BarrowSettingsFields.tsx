// The barrow settings (URL and model, kept in this browser's localStorage, never in the project) and the
// health status line. Shared by the prompt-level and decorate modals.
import { normaliseBarrowUrl, writeBarrowSettings, type BarrowSettings } from "../../llm/barrowSettings";
import { Row } from "../controls/Panel";
import { TextInput } from "../controls/Inputs";
import base from "../../styles/base.module.css";

export type BarrowHealthState = "checking" | { ok: true; model: string } | { ok: false; message: string };

export default function BarrowSettingsFields({ settings, onChange, health, onRecheck }: {
  settings: BarrowSettings;
  onChange: (s: BarrowSettings) => void;
  health: BarrowHealthState;
  onRecheck: () => void;
}) {
  const update = (s: BarrowSettings) => {
    const next = { url: normaliseBarrowUrl(s.url), model: s.model.trim().slice(0, 64) };
    writeBarrowSettings(next);
    onChange(next);
  };
  return (
    <div className={base.list}>
      <details>
        <summary>barrow settings</summary>
        <Row label="URL" title="Where barrow serve listens (kept in this browser only)">
          <TextInput value={settings.url} onChange={(url) => update({ ...settings, url })} />
        </Row>
        <Row label="Model" title="The model barrow should use; blank = barrow's configured model">
          <TextInput value={settings.model} placeholder="barrow's default" onChange={(model) => update({ ...settings, model })} />
        </Row>
      </details>
      <div className={base.row}>
        <span className={`${base.grow} ${health !== "checking" && !health.ok ? base.warn : base.muted}`}>
          {health === "checking"
            ? "Checking barrow…"
            : health.ok
              ? `barrow ready (model ${settings.model || health.model || "default"})`
              : health.message}
        </span>
        <button onClick={onRecheck} disabled={health === "checking"}>Check again</button>
      </div>
    </div>
  );
}
