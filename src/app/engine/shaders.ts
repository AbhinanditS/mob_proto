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
// One surface made from the pixels of the sources, not a generated picture.
//
// Every source has a role. The form gives a shape: its subject, framed, with
// the mask found by the vision model. The matter gives its best material
// patch. The colour gives the palette, the light its soft light and shade. The
// mix says how form and matter become one thing. All of it is continuous, so
// any version can morph into any other.
//
//   weights         how strong form and matter are
//   cohesion        own colours → one shared palette and light
//   contrast        soft tones → hard ones
//   expression      calm and pale → displaced and saturated
//   interpretation  recognisable → self-displaced
//   depth, scale, light   relief, size of the material, where light is from

export const SPECIMEN_FS = `${HEAD}
precision highp sampler2DArray;
in vec2 v;
uniform sampler2D u0, u1, u2, u3, u4;
uniform sampler2DArray uMini;     // small copies, subject mask in alpha
uniform float uLayer[5];          // -1: the mask is in the alpha of the texture itself
uniform int uN;
uniform float uW[5];
uniform float uForm[5], uMatter[5], uHue[5], uGlow[5];   // roles
uniform vec4 uFrame[5];           // framed subject: center, half size
uniform vec4 uPatch[5];           // material sample: center, half size
uniform vec2 uTone[5];            // lightness of ground and figure
uniform vec3 uMean[5], uSd[5];
uniform float uGloss, uBody;
uniform vec2 uLut[16];            // patches of the matter, dark to light
uniform float uMix[9];            // press wear window ink glass weave mosaic tint split
uniform float uTreat[12];
uniform float uCoh, uCon, uExp, uInt, uDepth, uScale, uLight;
uniform vec2 uOff;
uniform float uAng;
uniform vec3 uGround, uInk, uAccent, uSecond;
uniform vec3 uRamp[5];            // palette, dark to light
uniform vec3 uTune;               // warp, edge, grain
uniform float uSize;              // pixels of the target
uniform int uMode;                // 0 tile, 1 material only, 2 subject cut out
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
vec2 mirror(vec2 u) { return 1. - abs(1. - mod(u, 2.)); }

vec4 raw(int k, vec2 uv, float lod) {
  if (k == 0) return textureLod(u0, uv, lod);
  if (k == 1) return textureLod(u1, uv, lod);
  if (k == 2) return textureLod(u2, uv, lod);
  if (k == 3) return textureLod(u3, uv, lod);
  return textureLod(u4, uv, lod);
}
float lodOf(vec2 half2) { return max(0., log2(max(half2.x, half2.y) * 2. * 560. / uSize)); }

// A frame can be wider than its image when the ground is plain: beyond the edge
// there is only ground.
vec2 inside(vec2 uv) { return clamp(uv, .004, .996); }
float within(vec2 uv) { vec2 d = abs(uv - .5); return 1. - smoothstep(.49, .505, max(d.x, d.y)); }

// Soft mask, for bevels and shadows.
float maskSoft(int k, vec2 uv, float lod) {
  if (uLayer[k] < 0.) return raw(k, uv, lod + 1.).a;
  return textureLod(uMini, vec3(mirror(uv), uLayer[k]), lod).a;
}
// Sharp mask: the 128 px mask follows the edges of the large image.
float maskSharp(int k, vec2 uv) {
  if (uLayer[k] < 0.) return smoothstep(.3, .7, raw(k, uv, 0.).a);
  vec2 m = mirror(uv);
  vec3 ref = raw(k, uv, 1.).rgb;
  vec2 t = m * 128. - .5;
  vec2 b = floor(t);
  float s = 0., w = 1e-4;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    ivec2 at = ivec2(clamp(b + vec2(x, y), 0., 127.));
    vec4 c = texelFetch(uMini, ivec3(at, int(uLayer[k])), 0);
    vec2 d = b + vec2(x, y) - t;
    vec3 e = c.rgb - ref;
    float g = exp(-dot(d, d) * .55) * (.04 + exp(-dot(e, e) * 34.));
    s += g * c.a;
    w += g;
  }
  return smoothstep(.34, .66, s / w);
}

vec3 formLab(vec2 s, float extra) {
  vec3 c = vec3(0.);
  for (int k = 0; k < uN; k++) if (uForm[k] > .003) c += uForm[k] * toLab(raw(k, inside(uFrame[k].xy + s * uFrame[k].zw), lodOf(uFrame[k].zw) + extra).rgb);
  return c;
}
float formSoft(vec2 s, float lod) {
  float m = 0.;
  for (int k = 0; k < uN; k++) if (uForm[k] > .003) {
    vec2 uv = uFrame[k].xy + s * uFrame[k].zw;
    m += uForm[k] * maskSoft(k, inside(uv), lod) * within(uv);
  }
  return m;
}
float formSharp(vec2 s) {
  float m = 0.;
  for (int k = 0; k < uN; k++) if (uForm[k] > .003) {
    vec2 uv = uFrame[k].xy + s * uFrame[k].zw;
    m += uForm[k] * maskSharp(k, inside(uv)) * within(uv);
  }
  return m;
}
float grainSize;
// Two turned copies of the patch, mixed by a slow noise: no seams and no mirror
// symmetry.
vec3 matterLab(vec2 s, float extra) {
  vec3 c = vec3(0.);
  vec2 x = s * grainSize;
  vec2 y = vec2(-x.y, x.x) * 1.13 + vec2(1.7, .6);
  vec2 t1 = abs(mod(x + 1., 4.) - 2.) - 1.;       // back and forth inside the patch
  vec2 t2 = abs(mod(y + 1., 4.) - 2.) - 1.;
  float n = smoothstep(.4, .6, vnoise(x * 1.15 + 3.7));
  for (int k = 0; k < uN; k++) if (uMatter[k] > .003) {
    // What is no material (a page of text) gives its soft colours.
    float l = max(0., lodOf(uPatch[k].zw * grainSize)) + max(extra, 5.4 * smoothstep(.5, .22, uBody));
    vec3 a = n < .995 ? toLab(raw(k, uPatch[k].xy + t1 * uPatch[k].zw, l).rgb) : vec3(0.);
    vec3 b = n > .005 ? toLab(raw(k, uPatch[k].xy + t2 * uPatch[k].zw, l).rgb) : vec3(0.);
    c += uMatter[k] * mix(a, b, n);
  }
  return c;
}
// The matter as a whole picture, for looking through.
vec3 sceneLab(vec2 s, float extra) {
  vec3 c = vec3(0.);
  for (int k = 0; k < uN; k++) if (uMatter[k] > .003) {
    vec2 h = uFrame[k].zw / uFrame[k].w * .5;      // the full height of the image
    c += uMatter[k] * toLab(raw(k, vec2(.5) + s * h * min(1., .5 / h.x), lodOf(h) + extra).rgb);
  }
  return c;
}

// Relief of the form: its outline as a soft step, its drawing as detail.
float relief(vec2 s) {
  float m = formSoft(s, 1.3);
  float body = smoothstep(.12, .88, m);
  // Near black, compression noise looks like detail; a floor hides it.
  float fine = max(formLab(s, 1.2).x, .2) - max(formLab(s, 4.6).x, .2);
  fine = sign(fine) * max(abs(fine) - .025, 0.);
  return body + fine * .9 * (.3 + .7 * m);
}

void main() {
  float mini = uTreat[0], wild = uTreat[1], org = uTreat[2], geo = uTreat[3], fut = uTreat[4], play = uTreat[5];
  float soft = uTreat[6], rough = uTreat[7], retro = uTreat[8], night = uTreat[9], tile = uTreat[10], luxe = uTreat[11];
  vec2 full = v * 2. - 1.;      // row 0 of the texture is the top, as in image files
  vec2 q = full;
  vec2 dir = vec2(cos(uAng), sin(uAng));
  float la = mix(3.14159, 6.28318, uLight);      // left, over the top, to the right
  vec2 L2 = vec2(cos(la), sin(la));

  // Who gives what, and how much of it.
  vec3 fm = vec3(0.), fs = vec3(0.), mm = vec3(0.), ms = vec3(0.), M = vec3(0.), S = vec3(0.);
  float fw = 0., mw = 0.;
  vec2 tone = vec2(0.);
  for (int k = 0; k < uN; k++) {
    fm += uForm[k] * uMean[k]; fs += uForm[k] * uSd[k];
    mm += uMatter[k] * uMean[k]; ms += uMatter[k] * uSd[k];
    M += uHue[k] * uMean[k]; S += uHue[k] * uSd[k];
    fw += uForm[k] * uW[k]; mw += uMatter[k] * uW[k];
    tone += uForm[k] * uTone[k];
  }
  float share = fw / max(1e-3, fw + mw);
  float formAmt = smoothstep(0., .5, share) * (1. + .5 * smoothstep(.5, 1., share));
  float matAmt = smoothstep(0., .5, 1. - share) * (1. + .5 * smoothstep(.5, 1., 1. - share));
  grainSize = exp(mix(1.5, -.95, uScale));
  float depth = uDepth * 2. * formAmt * (1. - .8 * retro);

  // ---- layout of the tile

  // Pattern: the scene repeats in offset rows.
  float rep = 1. + 2. * smoothstep(0., 1., tile);
  if (tile > .01) {
    vec2 r = q * rep * .5 + .5;
    r.x += .5 * mod(floor(r.y), 2.) * smoothstep(.3, .9, tile);
    q = fract(r) * 2. - 1.;
  }
  // Minimal: the thing gets room.
  q *= 1. + .85 * mini;
  // Abstraction moves closer.
  q *= mix(1., .55, smoothstep(.35, 1., uInt));

  float amp = (.34 * smoothstep(.45, 1., uExp) + .55 * wild + .22 * org + .16 * uInt) * (1. - .85 * mini) * (1. - .8 * geo) * uTune.x;
  float fr = 1.1 + 1.1 * uInt + .7 * wild;
  vec2 bend = vec2(fbm(q * fr + uOff), fbm(q * fr + uOff.yx + 31.)) - .5;
  vec2 p = q + 1.7 * amp * bend;
  p = rot(wild * 1.7 * exp(-dot(q, q) * 1.6)) * p;
  float ribs = dot(full, dir) * 5.;
  float rib = fract(ribs) - .5;
  p += dir * rib * fut * .4;
  float melt = pow(smoothstep(.25, 1., uInt), 1.4);
  if (melt > .001) {
    float l0 = formLab(p, 3.6).x;
    p += melt * 1.2 * (l0 - tone.x) * (dir * .7 + vec2(-dir.y, dir.x) * sin(l0 * 11. + uOff.x));
  }
  // Retro print never lines up exactly.
  vec2 slip = retro * vec2(.022, -.016);

  // ---- surface

  float m = formSharp(p) * smoothstep(.0, .3, share);
  float mb = formSoft(p, 2.6);
  float e = 2.6 / uSize * 2.;
  vec2 gH = vec2(relief(p + vec2(e, 0.)) - relief(p - vec2(e, 0.)), relief(p + vec2(0., e)) - relief(p - vec2(0., e))) / (2. * e);

  vec2 sm = p * .9 + bend * .05;
  vec3 A0 = matterLab(sm, 0.);
  vec3 Al = matterLab(sm, 4.2);
  vec2 mg = vec2(matterLab(sm + vec2(e, 0.), .6).x - matterLab(sm - vec2(e, 0.), .6).x, matterLab(sm + vec2(0., e), .6).x - matterLab(sm - vec2(0., e), .6).x) / (2. * e);

  // One palette: what a source brings is moved to the colours of the direction.
  float dye = uCoh;
  vec3 A = mix(A0, vec3(mix(A0.x, (A0.x - mm.x) / max(ms.x, .03) * S.x + M.x, .55), (A0.yz - mm.yz) / max(ms.yz, .02) * S.yz + M.yz), dye);
  float pit = A0.x - Al.x;                         // small light and dark of the material
  A.x += pit * .35 * (matAmt - 1.);
  A = mix(vec3(uGround.x, uGround.yz), A, clamp(matAmt, 0., 1.));
  vec3 Flab = formLab(p, melt * .8);
  vec3 F = mix(Flab, vec3(mix(Flab.x, (Flab.x - fm.x) / max(fs.x, .03) * max(S.x, .12) + M.x, .3), (Flab.yz - fm.yz) / max(fs.yz, .02) * S.yz * .8 + M.yz), dye * .85);

  // Shared light: the soft light of the source that gives it.
  float glow = 0.;
  for (int k = 0; k < uN; k++) if (uGlow[k] > .003) glow += uGlow[k] * (toLab(raw(k, vec2(.5) + full * .45, 5.5).rgb).x - uMean[k].x);
  float sweep = -dot(full, L2);
  float key = .07 * sweep + glow * .22 * uCoh;

  float gloss = clamp(uGloss + .35 * luxe + .25 * fut - .4 * rough, 0., 1.);
  vec3 lamp = normalize(vec3(L2 * -1., .85));
  vec3 view = vec3(0., 0., 1.);
  vec3 halfv = normalize(lamp + view);

  vec3 c = vec3(0.);
  float total = 1e-4;
  float solid = m;                                 // alpha of the cut-out

  // Press: relief of the form in the material.
  if (uMix[0] > .002) {
    vec3 n = normalize(vec3(gH * .085 * depth - mg * .035 * matAmt * (.5 + uDepth), 1.));
    float dif = dot(n, lamp) - lamp.z;
    float sp = pow(max(dot(n, halfv), 0.), mix(12., 60., gloss)) - pow(halfv.z, mix(12., 60., gloss));
    vec3 x = A;
    x.x += dif * .58 + max(sp, 0.) * (.05 + .55 * gloss * gloss);
    // What is pressed is smoother, and has a tone of its own: in shade on a
    // light material, like foil on a dark one. Inside it, the drawing stays.
    float base = Al.x;
    float fill = base > .42 ? base - .17 - .06 * uCon : base + .24 + .1 * uCon;
    float draw = clamp((Flab.x - tone.y) * .75, -.3, .3);
    x.x = mix(x.x, fill + pit * .45 + dif * .5 + draw, .72 * m);
    x.yz = mix(x.yz, F.yz, .4 * m * (1. - .5 * uCoh));
    x.yz = mix(x.yz, uAccent.yz, (.34 + .3 * step(base, .42)) * m * uCoh * smoothstep(.0, .06, length(uAccent.yz)));
    c += uMix[0] * x; total += uMix[0];
  }
  // Wear: the subject made of the material, on the ground colour.
  vec3 ground = uGround;
  ground.x += .05 * sweep * (1. - night) + key * .5;
  float drop = formSoft(p + L2 * (.05 + .05 * depth) * (1. + .85 * mini), 3.2) * smoothstep(.0, .3, share);
  float touch = formSoft(p + L2 * .018, 1.8) * smoothstep(.0, .3, share);
  if (uMix[1] > .002) {
    vec3 n = normalize(vec3(gH * -.06 * depth - mg * .03 * matAmt * (.5 + uDepth), 1.));
    float sp = pow(max(dot(n, halfv), 0.), mix(10., 48., gloss)) - pow(halfv.z, mix(10., 48., gloss));
    float shade = (Flab.x - tone.y) * mix(.75, 1.05, uCon);
    vec3 x = A;
    x.x = mix(A.x, Al.x + pit, .3) + shade * .9 + (dot(n, lamp) - lamp.z) * .4 + max(sp, 0.) * (.04 + .55 * gloss * gloss);
    x.yz = mix(x.yz, F.yz, .18 * (1. - uCoh) + .06);
    vec3 g = ground;
    g.x -= (.20 * drop + .16 * touch) * (.5 + .5 * depth) * (uGround.x > .4 ? 1. : .45);
    c += uMix[1] * mix(g, x, m); total += uMix[1];
  }
  // Window: the silhouette opens onto the other picture.
  if (uMix[2] > .002) {
    vec3 x = sceneLab(p * .92, melt * 1.5);
    x = mix(x, vec3(mix(x.x, (x.x - mm.x) / max(ms.x, .03) * S.x + M.x, .3), (x.yz - mm.yz) / max(ms.yz, .02) * S.yz + M.yz), dye * .8);
    float inner = 1. - formSoft(p + L2 * .045 * (.4 + depth), 1.6);
    x.x -= .34 * inner * (.4 + .6 * depth);
    // The sheet is dark when the picture behind it is as light as the ground.
    vec3 g = mix(ground, vec3(mix(uInk.x, .16, step(.4, uGround.x)), uInk.yz) + vec3(.04 * sweep, 0., 0.), smoothstep(.36, .24, abs(mm.x - uGround.x)));
    g.x += (hash(floor(full * uSize * .25)) - .5) * .012;
    c += uMix[2] * mix(g, x, m); total += uMix[2];
  }
  // Ink: one colour of ink on the material; its grain breaks the ink.
  if (uMix[3] > .002) {
    vec3 f1 = formLab(p + slip, 0.);
    float cover = smoothstep(.05, .34 - .14 * uCon, abs(f1.x - tone.x) + .18 * length(f1.yz - fm.yz));
    cover = mix(cover, m, .25);
    float press = 1. - .75 * smoothstep(.015, .09, -pit * (1. + rough)) ;
    cover *= press * smoothstep(.0, .3, share);
    vec3 ink = A.x > .5 ? uInk : vec3(max(uGround.x, .9), uGround.yz);
    ink = mix(ink, uAccent, smoothstep(.45, .75, uExp) * step(.12, abs(uAccent.x - A.x)));
    vec3 x = mix(A, vec3(ink.x + pit * .5, mix(ink.yz, A.yz, .12)), cover * .94);
    c += uMix[3] * x; total += uMix[3];
  }
  // Glass: the form through the relief of the material.
  if (uMix[4] > .002) {
    vec2 lens = vec2(matterLab(sm + vec2(.04, 0.), 3.).x - matterLab(sm - vec2(.04, 0.), 3.).x, matterLab(sm + vec2(0., .04), 3.).x - matterLab(sm - vec2(0., .04), 3.).x);
    // A smooth material still bends the light a little.
    lens += .035 * (vec2(fbm(p * 2.4 + uOff + .1), fbm(p * 2.4 + uOff.yx + 9.)) - .5) * 2.;
    vec2 s = p + lens * (.5 + 1.3 * uDepth) * matAmt;
    float haze = .3 + 2.2 * (1. - uCon) * matAmt;
    vec3 a = formLab(s + lens * .10, haze), b = formLab(s - lens * .10, haze);
    vec3 x = vec3((a.x + b.x) * .5, a.y, b.z);
    x = mix(x, vec3(mix(x.x, (x.x - fm.x) / max(fs.x, .03) * S.x + M.x, .3), (x.yz - fm.yz) / max(fs.yz, .02) * S.yz + M.yz), dye * .75);
    vec3 n = normalize(vec3(-lens * 5. - mg * .06, 1.));
    x.x += .9 * pit * matAmt + max(pow(max(dot(n, halfv), 0.), 26.) - pow(halfv.z, 26.), 0.) * (.35 + .4 * gloss);
    x = mix(x, vec3(A.x, A.yz), .26 * matAmt);
    c += uMix[4] * x; total += uMix[4];
  }
  // Weave: large shapes of the form, fine detail of the material.
  if (uMix[5] > .002) {
    vec3 lo = formLab(p, 3.1);
    lo = mix(lo, vec3(mix(lo.x, (lo.x - fm.x) / max(fs.x, .03) * S.x + M.x, .45), (lo.yz - fm.yz) / max(fs.yz, .02) * S.yz + M.yz), dye);
    vec3 x = lo + (Flab - formLab(p, 3.1)) * .62 * formAmt + (A0 - Al) * vec3(1.35, .8, .8) * matAmt;
    x.x = mix(x.x, x.x + (Al.x - mm.x) * .45, .7);
    c += uMix[5] * x; total += uMix[5];
  }
  // Mosaic: the form laid out of pieces of the material.
  if (uMix[6] > .002) {
    float n = floor(mix(46., 12., uScale));
    vec2 g = (q * .5 + .5) * n;
    vec2 id = floor(g), f = fract(g) - .5;
    vec2 s = (id + .5) / n * 2. - 1. + (p - q) * .6;
    vec3 t = formLab(s, log2(uSize / n) - 1.2);
    float mk = smoothstep(.3, .7, formSoft(s, .6)) * smoothstep(.0, .3, share);
    // Figure and ground stay apart, whatever the light in the picture does.
    float far = tone.y > tone.x ? 1. : -1.;
    float want = clamp(.5 + (t.x - fm.x) / max(fs.x, .05) * .17 + (mk - .4) * far * .34, 0., 1.);
    int i = int(want * 15.);
    vec2 uv = uLut[i] + (vec2(hash(id), hash(id + 7.)) - .5) * .02;
    vec3 x = vec3(0.);
    for (int k = 0; k < uN; k++) if (uMatter[k] > .003) x += uMatter[k] * toLab(raw(k, uv + f * .07 * vec2(uFrame[k].z / uFrame[k].w, 1.), 0.).rgb);
    x = mix(x, vec3(mix(x.x, (x.x - mm.x) / max(ms.x, .03) * S.x + M.x, .3), (x.yz - mm.yz) / max(ms.yz, .02) * S.yz + M.yz), dye);
    x.x = mix(x.x, mix(max(uRamp[0].x, .2), min(uRamp[4].x, .94), want), .7);
    x.yz = mix(x.yz, uAccent.yz, .55 * mk * uCoh);
    float ed = max(abs(f.x), abs(f.y));
    x.x += dot(f, -L2) * .13 * uDepth - .16 * smoothstep(.44, .5, ed);
    c += uMix[6] * x; total += uMix[6];
  }
  // Tint: the form in the palette, dark to light.
  if (uMix[7] > .002) {
    float r = clamp((Flab.x - fm.x) / max(fs.x, .04) * mix(.22, .36, uCon) + .5, 0., 1.) * 4.;
    int i = int(min(r, 3.));
    vec3 g = mix(uRamp[i], uRamp[i + 1], smoothstep(0., 1., r - float(i)));
    vec3 x = vec3(mix(g.x, Flab.x, .45), mix(g.yz, F.yz, .3 * (1. - uCoh)));
    x.x += pit * .7 * matAmt;
    c += uMix[7] * x; total += uMix[7];
  }
  // Split: side by side.
  if (uMix[8] > .002) {
    float t = clamp(dot(p, dir) * .42 + .5, 0., 1.);
    float w = mix(.2, .003, pow(uCon, .55)) * uTune.y;
    vec3 other = mix(sceneLab(p * .95, 0.), A, .0);
    other = mix(other, vec3(other.x, (other.yz - mm.yz) / max(ms.yz, .02) * S.yz + M.yz), dye * .7);
    float side = smoothstep(share - w, share + w, t);
    vec3 x = mix(F, other, side);
    x += (Flab - formLab(p, 4.6)) * side * .55 * uCoh + (other - sceneLab(p * .95, 4.6)) * (1. - side) * .3 * uCoh;
    x.x -= .16 * exp(-max(t - share, 0.) * 46.) * step(share, t) * smoothstep(.35, .9, uCon);
    c += uMix[8] * x; total += uMix[8];
  }
  c /= total;
  c.x += key * (1. - m * .3);

  if (uMode == 1) {                                // only the material, lit
    vec3 n = normalize(vec3(mg * -.10, 1.));
    c = A;
    c.x += (dot(n, lamp) - lamp.z) * .5 + key * 1.3;
  }

  // ---- versions that cut the surface into pieces

  vec3 flat1 = uSecond, flat2 = uAccent;
  if (geo > .01 && uMode == 0) {
    vec2 g = full * 1.5;
    vec2 id = floor(g), f = fract(g) - .5;
    float h1 = vnoise(id * 1.37 + uOff), h2 = vnoise(id * 2.11 - uOff), h3 = vnoise(id * 3.3 + uOff.yx);
    vec2 corner = vec2(h1 > .5 ? .5 : -.5, h2 > .5 ? .5 : -.5);
    float arc = smoothstep(1. + 2. / uSize, 1. - 2. / uSize, length(f - corner));
    vec3 alt = h3 > .62 ? flat2 : h3 > .45 ? uGround : h3 > .3 ? flat1 : A;
    float on = step(.42, h1 * .5 + h3 * .5) ;
    c = mix(c, alt, mix(1. - arc, arc, step(.5, h2)) * on * smoothstep(0., .6, geo));
  }
  if (org > .01 && uMode == 0) {
    vec2 g0 = (full + .3 * bend) * 2.5 + uOff;
    vec2 i0 = floor(g0);
    float d1 = 9., d2 = 9., own = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 c0 = i0 + vec2(x, y);
      vec2 at0 = c0 + .5 + .72 * (vec2(hash(c0), hash(c0 + 37.)) - .5);
      float dd = length(g0 - at0);
      if (dd < d1) { d2 = d1; d1 = dd; own = hash(c0 + 11.); } else if (dd < d2) d2 = dd;
    }
    float seam = 1. - smoothstep(.03, .2, d2 - d1);
    vec3 stone = own > .66 ? A : own > .5 ? mix(flat1, A, .4) : c;
    c = mix(c, stone, smoothstep(0., .5, org));
    c.x += org * (.09 * (.5 - d1) - .2 * seam);
  }
  if (play > .01 && uMode == 0) {
    vec2 g = full * 2.2 + vec2(0., .5 * mod(floor(full.x * 2.2), 2.));
    float r = .3 + .1 * (vnoise(floor(g) + uOff) - .5);
    float dot1 = smoothstep(r + 4. / uSize, r - 4. / uSize, length(fract(g) - .5));
    float pick = vnoise(floor(g) * 1.9 + uOff.yx);
    vec3 fill = pick > .64 ? flat2 : pick > .5 ? flat1 : pick > .4 ? uGround : c;
    c = mix(c, fill, dot1 * smoothstep(.1, .7, play));
  }

  // ---- finish

  float mid = mix(M.x, .55, .4);
  c.x = mid + (c.x - mid) * mix(.76, 1.26, uCon) * (1. + .3 * rough);
  c.yz *= mix(.5, 1.45, uExp) * (1. - .4 * mini) * (1. + .25 * play) * (1. - .78 * rough);
  c.x += fut * (.15 * pow(max(0., 1. - abs(rib - .28) * 5.), 2.) - .09 * smoothstep(.2, .5, abs(rib)));
  c.yz += fut * .035 * vec2(sin(ribs * 6.28), cos(ribs * 6.28));
  if (soft > .01) {
    // Soft: a bright haze from the blurred scene.
    vec3 hz = mix(formLab(p, 5.), Al, .5);
    c = mix(c, vec3(mix(c.x, max(c.x, hz.x), .5) * .8 + .22, mix(c.yz, M.yz * 1.1, .3)), soft * .8);
  }
  if (rough > .01) {
    // Raw: photocopied, with torn tone.
    float gr = fbm(full * 26. + uOff) * .6 + hash(floor(full * uSize * .5)) * .4;
    c.x = mix(c.x, smoothstep(.36 + .3 * gr, .5 + .3 * gr, c.x) * .86 + .1, rough * .72);
  }
  if (retro > .01) {
    // Retro: two inks in dots on warm paper.
    float n = 44.;
    vec2 g = rot(.42) * full * n * .5;
    float d = length(fract(g) - .5);
    float tone1 = 1. - clamp((c.x - .12) / .82, 0., 1.);
    float ink1 = smoothstep(.09, -.05, d - .74 * sqrt(tone1) * .92);
    vec3 paper = vec3(.94, .004, .032);
    vec3 pr = mix(paper, mix(uInk, uAccent, smoothstep(.3, .75, c.x + .15)), ink1);
    pr.yz = mix(pr.yz, c.yz, .35);
    c = mix(c, pr, retro * .86);
  }
  if (night > .01 || luxe > .01) {
    float k = max(night, luxe * .8);
    float edge = clamp(dot(gH, L2) * -.05, 0., 1.) * mb;
    float lx = c.x;
    c.x = mix(c.x, pow(clamp(c.x, 0., 1.), 1.9) * .78, k) + k * (.38 * edge + .1 * m * lx);
    c.x += k * .22 * exp(-dot(full + L2 * -.55, full + L2 * -.55) * 1.4) * (.3 + m);
    c.yz = mix(c.yz, mix(c.yz, vec2(.012, .062), .55) * (.6 + 1.1 * c.x), luxe * .8);
  }

  c.x += (hash(gl_FragCoord.xy + uOff) - .5) * .02 * (1. + 2. * rough) * uTune.z;
  vec3 rgb = toRgb(c);
  if (uMode == 2) { o = vec4(rgb * solid, solid); return; }
  o = vec4(rgb, uMode == 1 ? 1. : max(solid, .02));
}`;
