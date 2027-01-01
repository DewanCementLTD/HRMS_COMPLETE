"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { fetchUiConfig } from "@/services/uiConfigService";

// The theme lives on <html data-theme data-mode>: CSS reads it from there
// (app/carbon.css), and so do the hooks below. THEME_BOOT_SCRIPT restores the
// last known values before the first paint.
const THEME_KEY = "ui-theme";
const MODE_KEY = "ui-mode";

export const THEME_BOOT_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="carbon"){var d=document.documentElement.dataset;d.theme="carbon";d.mode=localStorage.getItem("${MODE_KEY}")==="dark"?"dark":"light"}}catch(e){}`;

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

// Storage can be blocked (private mode); the theme then just isn't remembered.
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* not remembered */ }
}

function savedMode() {
  try { return localStorage.getItem(MODE_KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
}

function applyTheme(carbon: boolean) {
  const { dataset } = document.documentElement;
  if (carbon) {
    dataset.theme = "carbon";
    dataset.mode ??= savedMode();
  } else {
    delete dataset.theme;
    delete dataset.mode;
  }
  store(THEME_KEY, carbon ? "carbon" : null);
  listeners.forEach((fn) => fn());
}

function setDark(dark: boolean) {
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  store(MODE_KEY, dark ? "dark" : "light");
  listeners.forEach((fn) => fn());
}

/** `carbon`: this tenant uses the Carbon design. `dark`: the user picked dark mode. */
export function useTheme() {
  const carbon = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === "carbon", () => false);
  const dark = useSyncExternalStore(subscribe, () => document.documentElement.dataset.mode === "dark", () => false);
  return { carbon, dark };
}

/** Applies the tenant's theme once its config arrives. Rendered once, in the root layout. */
export function ThemeSync() {
  useEffect(() => {
    fetchUiConfig().then((c) => {
      // Missing = the config could not be read: keep what is on screen.
      if (c.ui_theme) applyTheme(c.ui_theme === "carbon");
    });
  }, []);
  return null;
}

/** Light / dark switch; nothing for tenants without the Carbon design. */
export function ThemeToggle() {
  const { carbon, dark } = useTheme();
  if (!carbon) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      onClick={() => setDark(!dark)}
      className="theme-toggle"
    >
      <span className="theme-toggle-label" aria-hidden="true">{dark ? "Dark mode" : "Light mode"}</span>
      <span className="theme-toggle-track" aria-hidden="true">
        <Sun className="h-3.5 w-3.5" />
        <Moon className="h-3.5 w-3.5" />
        <span className="theme-toggle-thumb">
          {dark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </span>
      </span>
    </button>
  );
}
