"use client";

// Surfaces and words that change into each other instead of being replaced.

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

export const SPRING = { type: "spring", stiffness: 420, damping: 36, mass: 0.9 } as const;
export const SOFT = { type: "spring", stiffness: 260, damping: 30 } as const;

// One card whose size follows whatever is inside it. The size is a spring, so
// a second change during the first one simply redirects it.
export function MorphCard({ id, radius, className, children }: { id: string; radius: number; className?: string; children: React.ReactNode }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // By name: a panel that returns while it is still leaving keeps its element,
  // so one shared ref would point at the panel that is about to go.
  const panels = useRef(new Map<string, HTMLDivElement>());
  useLayoutEffect(() => {
    const el = panels.current.get(id);
    if (!el) return;
    const read = () => el.offsetWidth > 0 && setSize((s) => (s && s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id]);
  return (
    <motion.div className={`card ${className ?? ""}`} initial={false} animate={size ? { width: size.w, height: size.h, borderRadius: radius } : { borderRadius: radius }} transition={SPRING}>
      <AnimatePresence initial={false}>
        <motion.div
          key={id}
          ref={(el) => void (el ? panels.current.set(id, el) : panels.current.delete(id))}
          className="card-inner"
          initial={{ opacity: 0, scale: 0.94, filter: "blur(8px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.97, filter: "blur(8px)", transition: { duration: 0.12 } }}
          transition={{ ...SPRING, opacity: { duration: 0.18 } }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}

// Letters that stay keep their place and slide; only the others change.
export function MorphText({ text }: { text: string }) {
  const letters = useMemo(() => {
    const seen = new Map<string, number>();
    return [...text].map((c) => {
      const n = seen.get(c) ?? 0;
      seen.set(c, n + 1);
      return { c, key: `${c}${n}` };
    });
  }, [text]);
  return (
    <span className="morph-text" aria-label={text}>
      <AnimatePresence mode="popLayout" initial={false}>
        {letters.map(({ c, key }) => (
          <motion.span
            key={key}
            layout="position"
            aria-hidden
            initial={{ opacity: 0, filter: "blur(4px)" }}
            animate={{ opacity: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.1 } }}
            transition={{ ...SPRING, opacity: { duration: 0.16 } }}
          >
            {c === " " ? "\u00a0" : c}
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}
