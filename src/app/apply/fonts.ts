// Typefaces for the pieces. Served from this site, and loaded only when a
// direction uses them.

import {
  Anton, Archivo_Black, Bodoni_Moda, Caveat, Doto, Hanken_Grotesk, JetBrains_Mono, Michroma, Nunito, Pinyon_Script, Shippori_Mincho, Silkscreen, UnifrakturCook,
} from "next/font/google";
import type { FontKey } from "../system";

const grotesk = Hanken_Grotesk({ subsets: ["latin"], preload: false });
const condensed = Anton({ subsets: ["latin"], weight: "400", preload: false });
const mono = JetBrains_Mono({ subsets: ["latin"], preload: false });
const pixel = Silkscreen({ subsets: ["latin"], weight: "400", preload: false });
const didone = Bodoni_Moda({ subsets: ["latin"], preload: false });
const script = Pinyon_Script({ subsets: ["latin"], weight: "400", preload: false });
const gothic = UnifrakturCook({ subsets: ["latin"], weight: "700", preload: false });
const dots = Doto({ subsets: ["latin"], preload: false });
const wide = Michroma({ subsets: ["latin"], weight: "400", preload: false });
const hand = Caveat({ subsets: ["latin"], preload: false });
const round = Nunito({ subsets: ["latin"], preload: false });
const heavy = Archivo_Black({ subsets: ["latin"], weight: "400", preload: false });
const mincho = Shippori_Mincho({ subsets: ["latin"], weight: ["500", "600"], preload: false });

export const FAMILY: Record<FontKey, string> = {
  grotesk: grotesk.style.fontFamily, condensed: condensed.style.fontFamily, mono: mono.style.fontFamily, pixel: pixel.style.fontFamily, didone: didone.style.fontFamily,
  script: script.style.fontFamily, gothic: gothic.style.fontFamily, dots: dots.style.fontFamily, wide: wide.style.fontFamily, hand: hand.style.fontFamily,
  round: round.style.fontFamily, heavy: heavy.style.fontFamily, mincho: mincho.style.fontFamily,
};

export async function ready(keys: FontKey[], weight: number) {
  await Promise.all(keys.flatMap((k) => [document.fonts.load(`${weight} 40px ${FAMILY[k]}`), document.fonts.load(`500 16px ${FAMILY[k]}`)])).catch(() => {});
}
