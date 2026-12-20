#version 300 es
precision highp float;

// One fragment shader for all four families. The same program draws the Julia
// inset: the caller sets a second viewport and passes its corner as u_origin.

uniform vec2 u_origin;      // lower-left corner of the viewport, in pixels
uniform vec2 u_resolution;  // size of the viewport, in pixels
uniform vec2 u_center;      // the complex number at the middle of the viewport
uniform float u_scale;      // complex units per pixel, the same on both axes
uniform int u_family;       // 0 Mandelbrot, 1 Julia, 2 Burning Ship, 3 Newton
uniform int u_iterations;
uniform int u_smooth;
uniform vec2 u_julia;
uniform float u_relaxation;
uniform vec3 u_palette[11];
uniform int u_paletteSize;

out vec4 outColor;

const float BAILOUT = 256.0;

vec3 palette(float t) {
  float x = clamp(t, 0.0, 1.0) * float(u_paletteSize - 1);
  int i = int(floor(x));
  int j = min(i + 1, u_paletteSize - 1);
  return mix(u_palette[i], u_palette[j], x - float(i));
}

// Newton's method on z^3 - 1. Each root takes a third of the palette, and a
// point darkens with the number of steps it needed to reach its root.
vec3 newton(vec2 z) {
  for (int n = 0; n < u_iterations; n++) {
    vec2 z2 = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
    vec2 f = vec2(z2.x * z.x - z2.y * z.y - 1.0, z2.x * z.y + z2.y * z.x);
    vec2 d = 3.0 * z2;
    float m = dot(d, d);
    if (m < 1e-12) break;
    z -= u_relaxation * vec2(f.x * d.x + f.y * d.y, f.y * d.x - f.x * d.y) / m;
    for (int root = 0; root < 3; root++) {
      float angle = 2.0943951 * float(root);
      if (distance(z, vec2(cos(angle), sin(angle))) < 0.001) {
        return palette(float(root + 1) / 3.0) * exp(-0.09 * float(n));
      }
    }
  }
  return vec3(0.0);
}

void main() {
  vec2 p = u_center + (gl_FragCoord.xy - u_origin - 0.5 * u_resolution) * u_scale;
  if (u_family == 3) {
    outColor = vec4(newton(p), 1.0);
    return;
  }

  vec2 z = u_family == 1 ? p : vec2(0.0);
  vec2 c = u_family == 1 ? u_julia : p;
  // The Burning Ship is drawn hull down, the way it is usually shown
  if (u_family == 2) c.y = -c.y;

  int n = 0;
  for (; n < u_iterations; n++) {
    if (dot(z, z) > BAILOUT) break;
    if (u_family == 2) z = abs(z);
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
  }

  // Draw contours of equal escape time. Measure spacing in screen pixels
  // so the fine lines disappear before they alias along the coastline.
  float count = float(n);
  if (u_smooth == 1) count += 1.0 - log2(0.5 * log2(max(dot(z, z), BAILOUT)));
  float spacing = max(fwidth(count), 0.0001);
  float d = abs(fract(count + 0.5) - 0.5) / spacing;
  float fine = abs(fract(count * 5.0 + 0.5) - 0.5) / (5.0 * spacing);

  if (n >= u_iterations) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float x = max(count, 0.0);
  float tone = sqrt(x / float(u_iterations)) * x / (x + 4.0);
  if (u_smooth == 1) {
    float line = (1.0 - smoothstep(0.2, 1.3, d)) * (1.0 - smoothstep(0.08, 0.35, spacing));
    float hatch = (1.0 - smoothstep(0.0, 1.0, fine)) * (1.0 - smoothstep(0.01, 0.07, spacing));
    float light = smoothstep(0.5, 4.0, x);
    tone = tone * (1.1 + 0.65 * cos(6.2831853 * count) * (1.0 - smoothstep(0.05, 0.5, spacing)))
         + light * (0.25 * line + 0.07 * hatch);
  }
  outColor = vec4(palette(tone), 1.0);
}
