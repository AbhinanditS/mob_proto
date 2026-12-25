"use client";

// DialKit panel for the feel of the app: springs, liquid links, the specimen
// shader. Loaded only when it is opened. Values apply to the running stage at
// once and stay on the device. In development, DialKit's Save writes them back
// to this file (next.config.ts wraps the config with withDialKit).

import { useEffect } from "react";
import { DialRoot, useDialKit } from "dialkit";
import "dialkit/styles.css";
import type { Stage } from "./engine/stage";
import { setTune } from "./engine/tune";

export default function Tune({ stage }: { stage: Stage | null }) {
  const motion = useDialKit("Motion", {
    object: { stiffness: [300, 60, 900, 10], damping: [0.8, 0.3, 1, 0.01] },
    morph: { stiffness: [190, 40, 700, 10], damping: [0.86, 0.3, 1, 0.01] },
    camera: { stiffness: [120, 30, 500, 10], damping: [1, 0.5, 1, 0.01] },
    sheet: { stiffness: [320, 80, 900, 10], damping: [0.94, 0.4, 1, 0.01] },
    tilt: [0.5, 0, 2, 0.05],
    lift: [1.05, 1, 1.3, 0.01],
  }, { id: "river-motion", persist: true });
  const links = useDialKit("Links", {
    reach: [16, 0, 60, 1],
    stretch: [72, 20, 200, 1],
    softness: [30, 2, 90, 1],
    hold: [520, 150, 1500, 10],
  }, { id: "river-links", persist: true, defaultCollapsed: true });
  const material = useDialKit("Material", {
    warp: [1, 0, 3, 0.05],
    edge: [1, 0.05, 4, 0.05],
    grain: [1, 0, 6, 0.1],
  }, { id: "river-material", persist: true, defaultCollapsed: true });
  const table = useDialKit("Table", {
    pebbles: [1, 0, 3, 0.05],
    tint: [0.5, 0, 1.5, 0.05],
  }, { id: "river-table", persist: true, defaultCollapsed: true });

  useEffect(() => {
    setTune({ motion, links, material, table });
    stage?.specimens.touch(null);
    stage?.wake();
  }, [motion, links, material, table, stage]);

  // Inline, below the top buttons: a floating panel would cover them on a phone.
  return <div className="tune"><DialRoot theme="light" mode="inline" defaultOpen productionEnabled /></div>;
}
