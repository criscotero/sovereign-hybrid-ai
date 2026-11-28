import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";

export type ThemePref = "system" | "light" | "dark";
const KEY = "sovereign-theme";
const media = () => matchMedia("(prefers-color-scheme: dark)");

function read(): ThemePref {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
function apply(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && media().matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** Light / dark / follow the system. Stored in localStorage as a per-browser UI preference only. */
export function ThemeSwitch() {
  const [pref, setPref] = useState<ThemePref>(read);
  useEffect(() => {
    apply(pref);
    try { if (pref === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, pref); } catch { /* storage blocked: still applied for this page */ }
    if (pref !== "system") return;
    const m = media(); const on = () => apply("system");
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [pref]);
  const opts: { id: ThemePref; icon: IconName; label: string }[] = [
    { id: "light", icon: "sun", label: "Light theme" },
    { id: "dark", icon: "moon", label: "Dark theme" },
    { id: "system", icon: "monitor", label: "Match system theme" },
  ];
  return (
    <span className="theme-switch" role="group" aria-label="Theme">
      {opts.map((o) => (
        <button key={o.id} type="button" aria-pressed={pref === o.id} aria-label={o.label} title={o.label} onClick={() => setPref(o.id)}>
          <Icon name={o.icon} size={13} />
        </button>))}
    </span>
  );
}
