/*
 * One small set of shaders draws the whole scene. Colours are display values on
 * black. Lines, points and light blend with MAX: overlaps take the brighter of
 * the two, so nothing has to be sorted and no seam is ever brighter than its
 * sides.
 *
 * A role's tone runs from 0 (dimmed by the filter) through 1 (lit) to 2 (lit and
 * glowing: the role in view).
 */
const common = /* glsl */ `
  uniform vec2 uView;         // drawing buffer, pixels
  uniform float uFocal;       // buffer pixels per world unit, one unit from the camera
  uniform float uReach;       // camera to the helix's axis
  uniform float uRatio;       // buffer pixels per CSS pixel
  uniform float uTone[ROLES];

  // The far side of the helix falls away into the dark, the role in view less so
  float depthFade(float w, float tone) {
    float far = 0.3 + 0.25 * max(tone - 1.0, 0.0);
    return mix(1.0, far, smoothstep(uReach - 8.0, uReach + 11.0, w));
  }
  vec4 project(vec3 point) {
    return projectionMatrix * modelViewMatrix * vec4(point, 1.0);
  }
  // Unit vector on screen, in pixels, along a direction in space
  vec2 screenAlong(vec4 here, vec3 point, vec3 direction) {
    vec4 ahead = project(point + direction * 0.05);
    return normalize((ahead.xy / ahead.w - here.xy / here.w) * uView);
  }
  float level(float tone) {
    return tone < 1.0 ? mix(0.13, 0.5, tone) : mix(0.5, 1.0, tone - 1.0);
  }
`

export const threadVertex = /* glsl */ `
  ${common}
  attribute vec3 along;
  attribute vec4 meta;
  uniform float uCursor;
  varying float vAcross;
  varying float vHalf;
  varying float vLevel;
  void main() {
    vec4 here = project(position);
    vec2 dir = screenAlong(here, position, along);
    float tone = uTone[int(meta.y)];
    float lit = max(tone - 1.0, 0.0);
    float cursor = meta.z < 0.0 ? 0.0 : lit * exp(-pow((meta.z - uCursor) * 110.0, 2.0));
    vHalf = max(uFocal / here.w * meta.w * mix(0.05, 0.085, lit) * (1.0 + cursor * 0.5), 0.55 * uRatio);
    float across = meta.x * (vHalf + 1.0);
    vAcross = across;
    vLevel = level(tone) * depthFade(here.w, tone) * mix(0.75, 1.0, step(0.9, meta.w));
    here.xy += vec2(-dir.y, dir.x) * across / uView * 2.0 * here.w;
    gl_Position = here;
  }
`

export const threadFragment = /* glsl */ `
  varying float vAcross;
  varying float vHalf;
  varying float vLevel;
  void main() {
    float cover = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
    if (cover < 0.02) discard;
    gl_FragColor = vec4(vec3(vLevel), cover);
  }
`

export const glowVertex = /* glsl */ `
  ${common}
  attribute vec3 end;
  attribute vec4 meta;
  uniform vec2 uSpan[ROLES];
  uniform float uCursor;
  varying vec2 vAt;          // this pixel, from the start of the piece
  varying vec2 vPiece;       // the end of the piece, from its start
  varying vec2 vReach;       // how far the light carries at each end, pixels
  varying vec2 vLight;       // its strength at each end

  float lightAt(float t, float w) {
    float light = 0.0;
    for (int i = 0; i < ROLES; i++) {
      float outside = max(0.0, max(uSpan[i].x - t, t - uSpan[i].y));
      light = max(light, max(uTone[i] - 1.0, 0.0) * exp(-outside * 90.0));
    }
    return light * depthFade(w, 1.0) * (1.0 + 0.5 * exp(-pow((t - uCursor) * 60.0, 2.0)));
  }

  void main() {
    vec4 a = project(position);
    vec4 b = project(end);
    vec2 from = a.xy / a.w * uView * 0.5;
    vPiece = b.xy / b.w * uView * 0.5 - from;
    vReach = uFocal / vec2(a.w, b.w) * 3.0;
    vLight = vec2(lightAt(meta.z, a.w), lightAt(meta.w, b.w));
    vec2 dir = normalize(vPiece);
    // Nothing to light here: fold the quad away
    float reach = max(vLight.x, vLight.y) > 0.01 ? max(vReach.x, vReach.y) : 0.0;
    vAt = (meta.x > 0.0 ? vPiece : vec2(0.0)) + dir * meta.x * reach + vec2(-dir.y, dir.x) * meta.y * reach;
    gl_Position = vec4((from + vAt) / uView * 2.0, 0.0, 1.0);
  }
`

export const glowFragment = /* glsl */ `
  varying vec2 vAt;
  varying vec2 vPiece;
  varying vec2 vReach;
  varying vec2 vLight;
  void main() {
    float h = clamp(dot(vAt, vPiece) / dot(vPiece, vPiece), 0.0, 1.0);
    float d = length(vAt - vPiece * h) / mix(vReach.x, vReach.y, h);
    float edge = max(0.0, 1.0 - d * d);
    float glow = mix(vLight.x, vLight.y, h) * edge * edge * (0.30 * exp(-d * 9.0) + 0.17 * exp(-d * 2.6));
    // A little noise, under one step of 8-bit colour, keeps the falloff from banding
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    gl_FragColor = vec4(vec3(glow + noise / 255.0 * step(0.002, glow)), 1.0);
  }
`

export const lineVertex = /* glsl */ `
  ${common}
  attribute vec2 meta;
  varying float vLevel;
  void main() {
    vec4 here = project(position);
    float tone = meta.y < 0.0 ? 0.0 : uTone[int(meta.y)];
    vLevel = meta.x * (meta.y < 0.0 ? 1.0 : (0.3 + 0.35 * min(tone, 1.0) + 0.35 * max(tone - 1.0, 0.0)) * depthFade(here.w, tone));
    // One buffer pixel is thinner to the eye on a dense screen
    vLevel = min(1.0, vLevel * (uRatio > 1.4 ? 1.25 : 1.0));
    gl_Position = here;
  }
`

export const levelFragment = /* glsl */ `
  varying float vLevel;
  void main() {
    gl_FragColor = vec4(vec3(vLevel), 1.0);
  }
`

export const pointVertex = /* glsl */ `
  ${common}
  attribute vec3 meta;
  uniform float uLink[LINKS];
  varying float vLevel;
  varying float vSize;
  void main() {
    vec4 here = project(position);
    vLevel = meta.y * (meta.z < 0.0 ? 1.0 : uLink[int(meta.z)] * depthFade(here.w, 1.0));
    // On a small canvas the dots of an arc shrink before they run together
    float size = meta.z < 0.0 ? meta.x * uRatio : min(meta.x * uRatio, uFocal / here.w * 0.2);
    vSize = vLevel > 0.004 ? size + 1.0 : 0.0;
    gl_PointSize = vSize;
    gl_Position = here;
  }
`

// A small diamond with a soft edge
export const pointFragment = /* glsl */ `
  varying float vLevel;
  varying float vSize;
  void main() {
    vec2 at = abs(gl_PointCoord - 0.5) * vSize;
    float cover = clamp((vSize * 0.5 - 0.5 - at.x - at.y) * 0.7071 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(vec3(vLevel * cover), 1.0);
  }
`

export const stationVertex = /* glsl */ `
  ${common}
  attribute vec3 corner;
  attribute float role;
  varying float vLevel;
  void main() {
    float tone = uTone[int(role)];
    vec4 here = project(position + corner * mix(0.62, 1.05, max(tone - 1.0, 0.0)));
    // Each face takes one flat shade from a fixed light over the viewer's left shoulder
    float facing = dot(normalMatrix * normal, normalize(vec3(-0.55, 0.75, 0.5)));
    float shade = mix(0.3, 1.0, smoothstep(-0.35, 0.8, facing));
    vLevel = shade * mix(level(tone), 1.0, min(tone, 1.0) * 0.5) * depthFade(here.w, tone);
    gl_Position = here;
  }
`
