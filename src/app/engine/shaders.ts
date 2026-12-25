// GLSL for the stage. Positions are in device pixels with y down.

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

const COMMON = `
float sdRound(vec2 p, vec2 h, float r) {
  vec2 q = abs(p) - h + r;
  return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - r;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
`;

// ---- sprites: images, tiles, hairlines and plain surfaces, instanced -------------

export const SPRITE_VS = `${HEAD}
layout(location=0) in vec2 corner;
layout(location=1) in vec4 aRect;   // center, half size
layout(location=2) in vec4 aStyle;  // rotation, corner radius, alpha, shadow
layout(location=3) in vec4 aTex;    // atlas layer (-1 = plain colour), hi-res mix, ring, dim
layout(location=4) in vec4 aColor;
uniform vec2 uRes;
out vec2 vP;
flat out vec4 vRect;
flat out vec4 vStyle;
flat out vec4 vTex;
flat out vec4 vColor;
void main() {
  float pad = 2. + aStyle.w * 34. + (aTex.z > 0. ? 14. : 0.);
  vP = corner * (aRect.zw + pad);
  float c = cos(aStyle.x), s = sin(aStyle.x);
  vec2 q = aRect.xy + mat2(c, s, -s, c) * vP;
  vRect = aRect; vStyle = aStyle; vTex = aTex; vColor = aColor;
  gl_Position = vec4(q / uRes * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;

export const SPRITE_FS = `${HEAD}
precision highp sampler2DArray;
in vec2 vP;
flat in vec4 vRect;
flat in vec4 vStyle;
flat in vec4 vTex;
flat in vec4 vColor;
uniform sampler2DArray uMini;
uniform sampler2D uHi;
uniform vec2 uClip;   // y below which pool images show, and the feather
uniform float uDpr;
uniform vec2 uRes;
uniform vec3 uBg;
out vec4 o;
${COMMON}
void main() {
  vec2 h = vRect.zw;
  float r = min(vStyle.y, min(h.x, h.y));
  float d = sdRound(vP, h, r);
  float cover = clamp(.5 - d, 0., 1.);
  vec3 c = vColor.rgb;
  float ca = vColor.a;
  if (vTex.x >= 0.) {
    vec2 uv = clamp(vP / h * .5 + .5, 0., 1.);
    c = texture(uMini, vec3(uv, vTex.x)).rgb;
    if (vTex.y > 0.) c = mix(c, texture(uHi, uv).rgb, vTex.y);
    ca = 1.;
  }
  c = mix(c, uBg, vTex.w);
  vec4 col = vec4(c, 1.) * cover * ca;
  // A white edge disappears on a pale table; a hairline keeps it.
  float line = clamp(1. - abs(d + .5 * uDpr) / uDpr, 0., 1.);
  col.rgb *= 1. - .07 * line * step(0., vTex.x);
  // Two-part shadow, contact and ambient, that grows with height.
  if (vStyle.w > 0.) {
    vec2 up = vec2(sin(vStyle.x), cos(vStyle.x));
    float s = vStyle.w;
    float d1 = sdRound(vP - up * s * 3., h, r);
    float d2 = sdRound(vP - up * s * 10., h - s * 3., r);
    float a = .10 * (1. - smoothstep(-4., 5. + s * 6., d1)) + .16 * (1. - smoothstep(-20. - s * 4., s * 26., d2)) * min(s, 1.4);
    col += vec4(0., 0., 0., a) * (1. - col.a);
  }
  if (vTex.z > 0.) {
    float w = 1. * uDpr;
    float ring = clamp(w + .5 - abs(d - 4. * uDpr * vTex.z), 0., 1.) * vTex.z;
    col = mix(col, vec4(.133, .133, .133, 1.), ring * (1. - cover));
  }
  col *= vStyle.z;
  float y = uRes.y - gl_FragCoord.y;
  col *= smoothstep(uClip.x, uClip.x + uClip.y, y);
  o = col;
}`;

// ---- the table: a pale ground with currents of pebbles --------------------------

export const FULL_VS = `${HEAD}
layout(location=0) in vec2 corner;
out vec2 v;
void main() { v = corner * .5 + .5; gl_Position = vec4(corner, 0., 1.); }`;

export const GROUND_FS = `${HEAD}
in vec2 v;
uniform vec2 uRes;
uniform vec3 uCam;     // table point at the screen center, zoom in device px
uniform vec3 uBg;
uniform float uPebbles;
out vec4 o;
${COMMON}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float pebble(vec2 p, float size) {
  vec2 g = p / size;
  // A pebble reaches less than half a cell past its own, so the four nearest
  // cells are enough.
  vec2 id = floor(g - .5);
  float best = 1.;
  for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    vec2 c = id + vec2(x, y);
    float h = hash(c), k = hash(c + 71.7);
    vec2 at = c + .5 + .5 * (vec2(h, k) - .5);
    // Two streams cross the table; pebbles are dense inside them.
    vec2 wp = at * size;
    float s1 = abs(wp.y - 260. * sin(wp.x * .0032 + .6) - 40.);
    float s2 = abs(wp.x * .82 + wp.y * .57 - 300. * sin(wp.y * .0026) + 120.);
    float flow = max(1. - s1 / 74., 1. - s2 / 62.) + .35 * (vnoise(wp * .02) - .5);
    float r = .34 * smoothstep(-.05, .3, flow) * (.7 + .5 * k);
    vec2 q = rot(h * 6.28) * (g - at);
    best = min(best, length(q * vec2(1., 1.55)) - r);
  }
  return best;
}
void main() {
  vec2 px = vec2(v.x, 1. - v.y) * uRes;
  vec2 p = (px - uRes * .5) / uCam.z + uCam.xy;
  float d = pebble(p, 15.);
  float aa = 1. / (15. * uCam.z);
  float m = (1. - smoothstep(-aa, aa, d)) * uPebbles;
  o = vec4(uBg * (1. - .045 * m), 1.);
}`;

// ---- links made by hand: one liquid surface around the linked objects -----------

export const GOO_MAX = 12;
export const GOO_FS = `${HEAD}
in vec2 v;
uniform vec2 uRes;
uniform int uBoxes;
uniform vec4 uBox[${GOO_MAX}];
uniform vec2 uTurn[${GOO_MAX}];
uniform int uNecks;
uniform vec4 uNeck[${GOO_MAX}];
uniform float uNeckR[${GOO_MAX}];
uniform float uSoft;
uniform float uAlpha;
uniform float uDpr;
uniform vec3 uHot;      // colour while two things are about to combine
uniform float uHeat;
out vec4 o;
${COMMON}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.) / k;
  return min(a, b) - h * h * k * .25;
}
float field(vec2 p) {
  float d = 1e5;
  for (int i = 0; i < uBoxes; i++) d = smin(d, sdRound(rot(-uTurn[i].x) * (p - uBox[i].xy), uBox[i].zw, uTurn[i].y), uSoft);
  for (int i = 0; i < uNecks; i++) {
    vec2 a = uNeck[i].xy, b = uNeck[i].zw, ab = b - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-3), 0., 1.);
    // Thinner in the middle, like something being pulled apart.
    float r = uNeckR[i] * (1. - .35 * sin(t * 3.14159));
    d = smin(d, length(p - a - ab * t) - r, uSoft);
  }
  return d;
}
void main() {
  vec2 p = vec2(v.x, 1. - v.y) * uRes;
  float d = field(p);
  if (d > 40. * uDpr) discard;
  float body = clamp(.5 - d, 0., 1.);
  float edge = clamp(1. - abs(d + .5 * uDpr) / uDpr, 0., 1.);
  float shade = .13 * (1. - smoothstep(-6. * uDpr, 22. * uDpr, field(p - vec2(0., 6. * uDpr))));
  vec3 c = mix(vec3(1.), uHot, uHeat * .16 * smoothstep(-60. * uDpr, 0., d));
  vec4 col = vec4(c * (1. - .05 * edge), 1.) * body;
  col += vec4(0., 0., 0., shade) * (1. - col.a);
  o = col * uAlpha;
}`;

// ---- specimen: what a direction looks like --------------------------------------
//
// A study made from the pixels of the sources, not a generated picture. Each
// slider has one visible job:
//   weights         area each source holds
//   cohesion        separate pieces → one surface with a shared palette
//   contrast        soft borders and tones → hard ones
//   expression      calm and pale → displaced and saturated
//   interpretation  recognisable → self-displaced colour and form
// The six treatments are continuous too, so any version can morph into any other.

export const SPECIMEN_FS = `${HEAD}
in vec2 v;
uniform sampler2D u0, u1, u2, u3, u4;
uniform int uN;
uniform float uW[5];
uniform float uAsp[5];
uniform vec3 uMean[5];
uniform vec3 uSd[5];
uniform float uCoh, uCon, uExp, uInt;
uniform float uTreat[6];
uniform vec2 uOff;
uniform float uAng;
uniform vec3 uPal[5];
uniform vec3 uTune;    // warp, edge, grain
out vec4 o;
${COMMON}
vec3 toLab(vec3 c) {
  c = mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c));
  float l = pow(dot(c, vec3(.4122214708, .5363325363, .0514459929)), 1./3.);
  float m = pow(dot(c, vec3(.2119034982, .6806995451, .1073969566)), 1./3.);
  float s = pow(dot(c, vec3(.0883024619, .2817188376, .6299787005)), 1./3.);
  return vec3(.2104542553*l + .793617785*m - .0040720468*s, 1.9779984951*l - 2.428592205*m + .4505937099*s, .0259040371*l + .7827717662*m - .808675766*s);
}
vec3 toRgb(vec3 c) {
  float l = c.x + .3963377774*c.y + .2158037573*c.z, m = c.x - .1055613458*c.y - .0638541728*c.z, s = c.x - .0894841775*c.y - 1.291485548*c.z;
  l = l*l*l; m = m*m*m; s = s*s*s;
  vec3 r = max(vec3(4.0767416621*l - 3.3077115913*m + .2309699292*s, -1.2684380046*l + 2.6097574011*m - .3413193965*s, -.0041960863*l - .7034186147*m + 1.707614701*s), 0.);
  return clamp(mix(12.92 * r, 1.055 * pow(r, vec3(1./2.4)) - .055, step(.0031308, r)), 0., 1.);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return .56 * vnoise(p) + .29 * vnoise(p * 2.03 + 17.) + .15 * vnoise(p * 4.1 + 5.); }

vec3 tap(int k, vec2 s, float lod) {
  float a = uAsp[k];
  vec2 uv = .5 + .5 * s * (a > 1. ? vec2(1. / a, 1.) : vec2(1., a));
  vec3 c;
  if (k == 0) c = textureLod(u0, uv, lod).rgb;
  else if (k == 1) c = textureLod(u1, uv, lod).rgb;
  else if (k == 2) c = textureLod(u2, uv, lod).rgb;
  else if (k == 3) c = textureLod(u3, uv, lod).rgb;
  else c = textureLod(u4, uv, lod).rgb;
  return toLab(c);
}

void main() {
  float mini = uTreat[0], wild = uTreat[1], org = uTreat[2], geo = uTreat[3], fut = uTreat[4], play = uTreat[5];
  vec2 q = v * 2. - 1.;   // row 0 of the texture is the top, as in image files
  vec2 full = q;

  // Minimal: the study shrinks to an object on a plain field.
  float win = mix(1.75, .5, smoothstep(0., 1., mini));
  vec2 at = mini * .16 * vec2(cos(uAng * 1.7), sin(uAng * 1.7));
  q = (q - at) / mix(1., .62, mini);

  vec2 dir = vec2(cos(uAng), sin(uAng));
  vec2 side = vec2(-dir.y, dir.x);

  // Displacement.
  float amp = (.42 * smoothstep(.3, 1., uExp) + .5 * wild + .34 * org + .2 * uInt) * (1. - .85 * mini) * (1. - .75 * geo) * uTune.x;
  float fr = 1.1 + 1.1 * uInt + .7 * wild;
  vec2 bend = vec2(fbm(q * fr + uOff), fbm(q * fr + uOff.yx + 31.)) - .5;
  vec2 p = q + 2. * amp * bend;
  p = rot(wild * 1.9 * exp(-dot(q, q) * 1.6)) * p;

  // Futuristic: ribbed glass across the direction.
  float ribs = dot(q, dir) * 4.5;
  float rib = fract(ribs) - .5;
  p += dir * rib * fut * .62;

  // Where each source is. t runs 0..1 across the tile; every source holds a
  // length of it equal to its weight.
  float t = dot(p, dir) * .42 + .5;

  // Organic: the surface grows in pebbles, and each one takes a side.
  float seam = 0.;
  if (org > .01) {
    vec2 g0 = (q + .3 * bend) * 2.7 + uOff;
    vec2 i0 = floor(g0);
    float d1 = 9., d2 = 9., own = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 c0 = i0 + vec2(x, y);
      vec2 at0 = c0 + .5 + .72 * (vec2(hash(c0), hash(c0 + 37.)) - .5);
      float dd = length(g0 - at0);
      if (dd < d1) { d2 = d1; d1 = dd; own = hash(c0 + 11.); } else if (dd < d2) d2 = dd;
    }
    t += org * (own - .5) * 1.15;
    seam = org * (1. - smoothstep(.02, .16, d2 - d1));
  }

  // Geometric: a grid of quarter circles decides per cell.
  vec2 g = q * 2.;
  vec2 id = floor(g);
  vec2 f = fract(g) - .5;
  float h1 = vnoise(id * 1.37 + uOff), h2 = vnoise(id * 2.11 - uOff);
  vec2 corner = vec2(h1 > .5 ? .5 : -.5, h2 > .5 ? .5 : -.5);
  float arc = step(length(f - corner), 1.);
  float tg = fract(.18 + h1 * .5 + arc * .5);
  t = mix(t, mix(t, tg, .86), geo);

  // Playful: dots that show the opposite material.
  vec2 pg = q * 2.4 + vec2(0., .5 * mod(floor(q.x * 2.4), 2.));
  float dots = smoothstep(.32, .32 - .03, length(fract(pg) - .5) + .1 * (vnoise(floor(pg) + uOff) - .5));
  t = mix(t, fract(t + .5), step(.5, dots * step(.02, play)) * smoothstep(0., .5, play));

  t = clamp(t, 0., 1.);
  float soft = mix(.2, .003, pow(uCon, .55)) * uTune.y;

  // Mean of the mix, for the shared palette.
  vec3 M = vec3(0.), S = vec3(0.);
  for (int k = 0; k < uN; k++) { M += uW[k] * uMean[k]; S += uW[k] * uSd[k]; }

  float zoom = mix(.95, 1.55, uExp) * mix(1., 1.2, wild);
  vec2 s = mix(q, p, .3 + .7 * max(uInt, max(fut, wild))) / zoom;
  float melt = pow(smoothstep(.28, 1., uInt), 1.5);
  float unify = uCoh * .85;

  vec3 piece = vec3(0.), low = vec3(0.), fine = vec3(0.);
  float from = 0., total = 0., rim = 0.;
  for (int k = 0; k < uN; k++) {
    float to = from + uW[k];
    float a = k == 0 ? 1. : smoothstep(from - soft, from + soft, t);
    float b = k == uN - 1 ? 0. : smoothstep(to - soft, to + soft, t);
    float w = max(a - b, 0.) * step(.0005, uW[k]);
    vec2 z = s;
    if (melt > .001) {
      // Interpretation: the image is displaced by its own light.
      float L = tap(k, s, 4.).x;
      z += melt * 1.9 * (L - .5) * (dir * .8 + side * sin(L * 11. + uOff.x));
    }
    vec3 c = tap(k, z, melt * 1.8);
    vec3 l = tap(k, z, 5.);
    vec3 kc = (c - uMean[k]) / max(uSd[k], .02) * max(S, .02) + M;
    vec3 kl = (l - uMean[k]) / max(uSd[k], .02) * max(S, .02) + M;
    c = mix(c, kc, unify);
    l = mix(l, kl, unify);
    piece += w * c;
    total += w;
    low += uW[k] * l;
    fine += sqrt(uW[k]) * (c - l);
    if (k > 0 && uW[k] > .0005) rim += exp(-max(t - from, 0.) * 46.) * step(from, t);
    from = to;
  }
  piece /= max(total, 1e-3);
  vec3 whole = low + fine * mix(.75, 1.35, uCon);
  // Versions that are built from pieces keep their pieces.
  float merge = smoothstep(.3, 1., uCoh) * .92 * (1. - .75 * max(geo, max(play, org)));
  vec3 c = mix(piece, whole, merge);
  c.x -= .16 * rim * smoothstep(.35, .9, uCon) * (1. - merge);   // one sheet lies on the other

  c.x -= .2 * seam * (.5 + .5 * uCon);

  // Tone and saturation.
  c.x = M.x + (c.x - M.x) * mix(.78, 1.28, uCon);
  c.yz *= mix(.45, 1.5, uExp) * (1. - .45 * mini) * (1. + .3 * play);
  c.x = mix(c.x, mix(c.x, .93, .28), smoothstep(.5, 0., uExp));

  // Ribbed glass catches light.
  c.x += fut * (.16 * pow(max(0., 1. - abs(rib - .28) * 5.), 2.) - .1 * smoothstep(.2, .5, abs(rib)));
  c.yz += fut * .035 * vec2(sin(ribs * 6.28), cos(ribs * 6.28));

  // Some dots take a palette colour outright.
  float pick = vnoise(floor(pg) * 1.9 + uOff.yx);
  vec3 accent = pick > .62 ? uPal[1] : pick > .5 ? uPal[2] : c;
  c = mix(c, accent, dots * smoothstep(.2, .8, play));

  // The plain field of a minimal version.
  float inside = 1. - smoothstep(-.006, .006, sdRound(full - at, vec2(win), .09));
  float under = .1 * (1. - smoothstep(-.1, .24, sdRound(full - at - vec2(0., .07), vec2(win), .09)));
  vec3 plain = mix(uPal[0], vec3(.955, uPal[0].yz * .25), .72);
  plain.x -= under * mini;
  c = mix(c, mix(plain, c, inside), smoothstep(.05, .35, mini));

  c.x += (hash(gl_FragCoord.xy + uOff) - .5) * .022 * uTune.z;
  o = vec4(toRgb(c), 1.);
}`;
