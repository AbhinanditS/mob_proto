import React from "react";

const Svg = ({ children, size = 22, width = 1.7 }: { children: React.ReactNode; size?: number; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

export const Icon = {
  search: () => <Svg size={16} width={2.4}><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.6-4.6" /></Svg>,
  plus: () => <Svg><path d="M12 5v14M5 12h14" /></Svg>,
  close: () => <Svg size={18} width={2}><path d="M6 6l12 12M18 6L6 18" /></Svg>,
  undo: () => <Svg size={19} width={1.9}><path d="M8 5L4 9l4 4" /><path d="M4 9h10a6 6 0 010 12h-3" /></Svg>,
  more: () => <Svg size={19} width={2.6}><path d="M5 12h.01M12 12h.01M19 12h.01" /></Svg>,
  tables: () => <Svg size={19}><rect x="4" y="8" width="12" height="12" rx="3.4" /><path d="M8.5 4.5h7a4 4 0 014 4v7" /></Svg>,
  heart: ({ on = false }: { on?: boolean }) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill={on ? "var(--rausch)" : "none"} stroke={on ? "var(--rausch)" : "currentColor"} strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
      <path d="M12 20.2S3.8 15.4 3.8 9.4A4.4 4.4 0 0112 7a4.4 4.4 0 018.2 2.4c0 6-8.2 10.8-8.2 10.8z" />
    </svg>
  ),
  bin: () => <Svg><path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12.2h8.4L17 7" /></Svg>,
  copy: () => <Svg><rect x="8.5" y="8.5" width="11" height="11" rx="3" /><path d="M15.5 5.5a2 2 0 00-2-1.5h-6a3 3 0 00-3 3v6a2 2 0 001.5 2" /></Svg>,
  expand: () => <Svg><path d="M13.5 4.5h6v6M10.5 19.5h-6v-6M19.5 4.5l-6.3 6.3M4.5 19.5l6.3-6.3" /></Svg>,
  similar: () => <Svg><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" /><path d="M7 7a7 7 0 000 10M17 7a7 7 0 010 10M4.2 4.4a11 11 0 000 15.2M19.8 4.4a11 11 0 010 15.2" /></Svg>,
  table: () => <Svg><rect x="4.5" y="4.5" width="15" height="15" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></Svg>,
  tune: () => <Svg><path d="M4.5 8h8M17.5 8h2M4.5 16h2M11.5 16h8" /><circle cx="15" cy="8" r="2.4" /><circle cx="9" cy="16" r="2.4" /></Svg>,
  check: () => <Svg><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>,
  again: () => <Svg><path d="M19 8.5A8 8 0 104.3 14" /><path d="M19.5 4v4.8h-4.8" /></Svg>,
  vary: () => (
    <Svg size={17} width={2}><circle cx="12" cy="12" r="2.4" fill="currentColor" /><path d="M12 3.2v2.6M12 18.2v2.6M4.4 7.6l2.2 1.3M17.4 15.1l2.2 1.3M4.4 16.4l2.2-1.3M17.4 8.9l2.2-1.3" /></Svg>
  ),
  play: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M4 7.2C4 5.4 5.4 4 7.2 4h4.1v8.6L4 14.4zM13 4h3.8C18.6 4 20 5.4 20 7.2v2.3l-7 2.4zM20 11.3v5.5c0 1.8-1.4 3.2-3.2 3.2h-1.6L13 13.7zM11.4 14.2L13.5 20H7.2C5.4 20 4 18.6 4 16.8v-.8z" />
    </svg>
  ),
  use: () => <Svg size={18} width={2}><rect x="4" y="4" width="9" height="13" rx="2" /><rect x="11" y="10" width="9" height="10" rx="2.6" fill="var(--ink)" /></Svg>,
  take: () => <Svg size={18} width={2}><path d="M12 14V4M8.5 7.2L12 3.8l3.5 3.4" /><path d="M6 11.5v6a2.5 2.5 0 002.5 2.5h7a2.5 2.5 0 002.5-2.5v-6" /></Svg>,
  back: () => <Svg size={20} width={2}><path d="M14.5 5.5L8 12l6.5 6.5" /></Svg>,
  text: () => <Svg><path d="M5 7h14M5 12h14M5 17h8" /></Svg>,
  picture: () => <Svg><rect x="4" y="5" width="16" height="14" rx="3.5" /><circle cx="9" cy="10" r="1.5" /><path d="M5 17l4.5-4 3 2.5L16 12l4 4" /></Svg>,
};

// Arrangement marks: each one is a small drawing of the arrangement itself.
export const Mark = {
  spiral: () => <Svg width={1.8}><path d="M12 12.2c.7-1.3 2.7-.8 2.8.9.1 2.1-2.4 3.3-4.4 2.3-2.7-1.4-2.5-5.3.2-6.9 3.5-2 7.7.4 8 4.5.3 4.9-4.7 8.1-9.3 6.3C4.7 17.5 3.3 12 5.8 8.1" /></Svg>,
  wall: () => <Svg width={1.8}><rect x="4" y="4" width="7" height="9" rx="2" /><rect x="4" y="16" width="7" height="4" rx="1.6" /><rect x="14" y="4" width="6" height="5" rx="1.8" /><rect x="14" y="12" width="6" height="8" rx="2" /></Svg>,
  cloud: () => (
    <Svg width={0}>
      {[[12, 12, 2.7], [6.5, 9, 1.7], [17.5, 8.2, 2], [8.3, 17, 2.1], [16.5, 16.3, 1.5], [12.2, 5.2, 1.4], [4.2, 14.3, 1.1], [20.2, 13, 1.1], [12.8, 20, 1.1]].map(([x, y, r]) => (
        <circle key={`${x}`} cx={x} cy={y} r={r} fill="currentColor" />
      ))}
    </Svg>
  ),
  colour: () => <Svg width={1.8}><circle cx="9" cy="9.5" r="5" /><circle cx="15" cy="9.5" r="5" /><circle cx="12" cy="15" r="5" /></Svg>,
  taste: () => <Svg width={1.8}><circle cx="12" cy="12" r="3" fill="currentColor" /><circle cx="12" cy="12" r="8.2" strokeDasharray="1.5 3.6" /></Svg>,
  saved: () => <Icon.heart />,
};

// What a source gives: shape, surface, palette, light.
export const RoleMark = {
  form: () => <Svg size={18} width={1.9}><path d="M12 4l7.5 13.5h-15z" /></Svg>,
  matter: () => <Svg size={18} width={1.9}><path d="M4 9c3-3 5 3 8 0s5 3 8 0M4 15c3-3 5 3 8 0s5 3 8 0" /></Svg>,
  colour: () => <Svg size={18} width={1.9}><path d="M12 4s5.5 6 5.5 10a5.5 5.5 0 01-11 0C6.5 10 12 4 12 4z" /></Svg>,
  light: () => <Svg size={18} width={1.9}><circle cx="12" cy="12" r="3.6" /><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M18 6l-1.4 1.4M7.4 16.6L6 18" /></Svg>,
};
