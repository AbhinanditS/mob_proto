"use client";

import React, { useRef } from "react";
import { clamp } from "../types";
import { useDrag } from "./hooks";

// A slider from 0 to 1 with its name on it.
export function Slide({ label, value, set, className = "" }: { label: string; value: number; set: (v: number) => void; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const at = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    set(clamp((x - r.left - r.height / 2) / (r.width - r.height)));
  };
  const drag = useDrag({ start: (d) => at(d.x), move: (d) => at(d.x) });
  return (
    <div
      className={`dial small ${className}`} ref={el} {...drag} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" ? 0.06 : e.key === "ArrowLeft" ? -0.06 : 0;
        if (!d) return;
        e.stopPropagation();
        set(clamp(value + d));
      }}
    >
      <div className="dial-fill" style={{ width: `calc(${value * 100}% + (1 - ${value}) * var(--dial))` }}><i /></div>
      <span className="dial-name">{label}</span>
    </div>
  );
}
