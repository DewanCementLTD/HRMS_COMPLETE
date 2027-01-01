"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { useTheme } from "./theme";
import s from "./carbon-sky.module.css";

function phaseFor(hour: number) {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "day";
  return "evening";
}

/** Animated sky behind the dashboard greeting. Dark mode is always night; light
 * mode follows the clock, with dusk standing in for the night hours. */
export function CarbonSky() {
  const { dark } = useTheme();
  const [phase] = useState(() => phaseFor(new Date().getHours()));
  const sky = dark ? "night" : phase;
  return (
    <div className={s.scene} data-sky={sky} aria-hidden="true">
      {(["morning", "day", "evening", "night"] as const).map((k) => (
        <div key={k} className={cn(s.layer, s[k], sky === k && s.on)} />
      ))}
      <div className={s.stars} />
      <div className={cn(s.cloud, s.distant)} />
      <div className={cn(s.cloud, s.mid)} />
      <div className={s.celestial}>
        <div className={s.sun} />
        <div className={s.moon} />
      </div>
      <div className={cn(s.cloud, s.close)} />
      <div className={cn(s.layer, s.dayScrim, !dark && s.on)} />
      <div className={cn(s.layer, s.nightScrim, dark && s.on)} />
      <div className={s.rings} />
    </div>
  );
}
