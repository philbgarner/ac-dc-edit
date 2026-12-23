// The barrow settings, its health check and the routes it lists, shared by everything that asks it for something.
import { useCallback, useEffect, useState } from "react";
import type { BarrowHealthState } from "./BarrowSettingsFields";
import { readBarrowSettings, type BarrowSettings } from "../../llm/barrowSettings";
import { barrowErrorMessage, barrowHas, barrowHealth, type BarrowHealth } from "../../llm/barrowClient";

export interface Barrow {
  settings: BarrowSettings;
  setSettings: (s: BarrowSettings) => void;
  health: BarrowHealthState;
  healthOk: boolean;
  /** False only when barrow answered and doesn't list the route. */
  hasRoute: (route: string) => boolean;
  recheck: () => void;
}

export function useBarrow(): Barrow {
  const [settings, setSettings] = useState<BarrowSettings>(() => readBarrowSettings());
  const [health, setHealth] = useState<BarrowHealthState>("checking");
  const [answer, setAnswer] = useState<BarrowHealth | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const c = new AbortController();
    setHealth("checking");
    barrowHealth(settings, { signal: c.signal })
      .then((h) => {
        if (c.signal.aborted) return;
        setHealth({ ok: true, model: h.model });
        setAnswer(h);
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        setHealth({ ok: false, message: barrowErrorMessage(e, settings.url) });
        setAnswer(null);
      });
    return () => c.abort();
    // settings.model doesn't change what /health answers; only the URL does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.url, round]);

  const recheck = useCallback(() => setRound((n) => n + 1), []);
  return {
    settings, setSettings, health, recheck,
    healthOk: health !== "checking" && health.ok,
    hasRoute: (route) => !answer || barrowHas(answer, route),
  };
}
