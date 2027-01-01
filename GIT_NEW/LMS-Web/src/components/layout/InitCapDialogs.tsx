"use client";

import { initCap } from "@/lib/textCase";

// alert() and confirm() are drawn by the browser, so the CSS initcap rule cannot reach them.
if (typeof window !== "undefined") {
  const { alert, confirm } = window;
  window.alert = (m?: unknown) => alert.call(window, initCap(String(m ?? "")));
  window.confirm = (m?: string) => confirm.call(window, initCap(m ?? ""));
}

/** Rendered once in the root layout, only so that this module loads. */
export function InitCapDialogs() {
  return null;
}
