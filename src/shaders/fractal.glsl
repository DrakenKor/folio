#version 300 es
precision highp float;

// One fragment shader for all four families. The same program draws the Julia
// inset: the caller sets a second viewport and passes its corner as u_origin.

uniform vec2 u_origin;      // lower-left corner of the viewport, in pixels
uniform vec2 u_resolution;  // size of the viewport, in pixels
uniform vec2 u_jitter;      // where in the pixel to sample, from its centre
uniform vec2 u_center;      // the complex number at the middle of the viewport
uniform float u_scale;      // complex units per pixel, the same on both axes
uniform int u_family;       // 0 Mandelbrot, 1 Julia, 2 Burning Ship, 3 Newton
uniform int u_iterations;
uniform float u_span;       // the iteration count that runs the palette end to end
uniform int u_smooth;
uniform vec2 u_julia;
uniform float u_relaxation;
uniform vec3 u_palette[11];
uniform int u_paletteSize;

out vec4 outColor;

const float TAU = 6.2831853;
// |z| squared at escape. Large, so the fractional count joins up exactly
// where the whole count changes.
const float BAILOUT = 65536.0;
const float NEAR = 1e-6;
const vec2 ROOTS[3] = vec2[3](vec2(1.0, 0.0), vec2(-0.5, 0.8660254), vec2(-0.5, -0.8660254));

vec3 palette(float t) {
  float x = clamp(t, 0.0, 1.0) * float(u_paletteSize - 1);
  int i = int(floor(x));
  int j = min(i + 1, u_paletteSize - 1);
  return mix(u_palette[i], u_palette[j], x - float(i));
}

// Steps of Newton's method on z^3 - 1 before z is at a root, and which root.
// The fraction is how far through its last step the point arrived.
float newton(vec2 z, out int found) {
  found = -1;
  float before = 1.0;
  for (int n = 0; n < u_iterations; n++) {
    vec2 z2 = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
    vec2 f = vec2(z2.x * z.x - z2.y * z.y - 1.0, z2.x * z.y + z2.y * z.x);
    vec2 d = 3.0 * z2;
    float m = dot(d, d);
    if (m < 1e-12) break;
    z -= u_relaxation * vec2(f.x * d.x + f.y * d.y, f.y * d.x - f.x * d.y) / m;
    float gap = 1e9;
    int closest = 0;
    for (int root = 0; root < 3; root++) {
      vec2 away = z - ROOTS[root];
      float away2 = dot(away, away);
      if (away2 < gap) { gap = away2; closest = root; }
    }
    if (gap < NEAR) {
      found = closest;
      float a = log(min(before, 1.0) + 1e-12);
      float b = log(gap + 1e-14);
      return float(n) + clamp((log(NEAR) - a) / min(b - a, -1e-4), 0.0, 1.0);
    }
    before = gap;
  }
  return 0.0;
}

// Steps before z escapes, or -1 if it has not by the last
float escape(vec2 p) {
  vec2 z = u_family == 1 ? p : vec2(0.0);
  vec2 c = u_family == 1 ? u_julia : p;
  // The Burning Ship is drawn hull down, the way it is usually shown
  if (u_family == 2) c.y = -c.y;
  if (u_family == 0) {
    // Inside the main cardioid or the bulb beside it, nothing ever escapes
    float x = p.x - 0.25;
    float y2 = p.y * p.y;
    float q = x * x + y2;
    if (q * (q + x) < 0.25 * y2 || (p.x + 1.0) * (p.x + 1.0) + y2 < 0.0625) return -1.0;
  }

  // An orbit that comes back to exactly where it was will go round for ever
  vec2 seen = z;
  int check = 8;
  for (int n = 0; n < u_iterations; n++) {
    if (u_family == 2) z = abs(z);
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    float size = dot(z, z);
    if (size > BAILOUT) {
      float count = float(n + 1);
      return u_smooth == 1 ? count + 1.0 - log2(0.5 * log2(size)) : count;
    }
    if (z == seen) return -1.0;
    if (n == check) { seen = z; check *= 2; }
  }
  return -1.0;
}

void main() {
  vec2 p = u_center + (gl_FragCoord.xy + u_jitter - u_origin - 0.5 * u_resolution) * u_scale;
  int root = 0;
  float count = u_family == 3 ? newton(p, root) : escape(p);

  // Contours at equal counts, spaced in screen pixels so the fine ones fade out
  // before they crowd together
  float spacing = max(length(vec2(dFdx(count), dFdy(count))), 0.0001);
  float whole = abs(fract(count + 0.5) - 0.5) / spacing;
  float fifth = abs(fract(count * 5.0 + 0.5) - 0.5) / (5.0 * spacing);
  float line = (1.0 - smoothstep(0.3, 1.4, whole)) * (1.0 - smoothstep(0.08, 0.35, spacing));
  float hatch = (1.0 - smoothstep(0.1, 1.1, fifth)) * (1.0 - smoothstep(0.01, 0.07, spacing));
  float wave = cos(TAU * count) * (1.0 - smoothstep(0.05, 0.5, spacing));

  if (u_family == 3) {
    // Each root takes a third of the palette, darker the longer it took to reach
    if (root < 0) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    float shade = u_smooth == 1
      ? 0.62 * exp(-0.11 * count) * (1.0 + 0.3 * wave) + 0.24 * line + 0.06 * hatch
      : 0.7 * exp(-0.11 * floor(count));
    outColor = vec4(palette(float(root + 1) / 3.0) * shade, 1.0);
    return;
  }

  if (count < 0.0) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float x = max(count, 0.0);
  float tone = sqrt(x / u_span) * x / (x + 4.0);
  if (u_smooth == 1) {
    float light = smoothstep(0.5, 4.0, x);
    tone = tone * (1.0 + 0.3 * wave) + light * (0.2 * line + 0.05 * hatch);
  }
  outColor = vec4(palette(tone), 1.0);
}
