// Constellation
// Drag the eclipse through the stars.
uniform float radius; // @slider 0 0.35 0.19
uniform float drift; // @slider 0 2 0.4
uniform float links; // @slider 0 1 0.42

const float ROWS = 12.0;

vec2 hash(vec2 cell) {
  vec3 p = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy);
}

// Where the diamond that lives in this cell is now
vec2 home(vec2 cell) {
  vec2 seed = hash(cell);
  vec2 phase = iTime * drift * (0.5 + seed) + seed * 6.2831;
  return cell + 0.5 + 0.4 * sin(phase);
}

float diamond(vec2 p, vec2 at, float size, float px) {
  vec2 d = abs(p - at);
  return 1.0 - smoothstep(size - px, size + px, d.x + d.y);
}

// A thin line from a to b that fades as they move apart
float link(vec2 p, vec2 a, vec2 b, float px) {
  vec2 pa = p - a, ba = b - a;
  float along = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  float gap = length(pa - ba * along);
  float near = 1.0 - smoothstep(0.5, 1.1, length(ba));
  return near * (1.0 - smoothstep(0.0, 1.5 * px, gap));
}

// Dust in a second, slower layer
float dust(vec2 p, float px) {
  vec2 seed = hash(floor(p));
  vec2 d = fract(p) - 0.13 - 0.74 * seed;
  float shine = hash(floor(p) + 0.5).y;
  float blur = 1.0 + 55.0 * px * px;
  return shine * shine * exp(-180.0 * dot(d, d) / blur) / blur;
}

// Each winding strand catches light on a different arc.
float corona(vec2 dir, float gap, float time) {
  float light = 0.0;
  for (int i = 0; i < 16; i++) {
    float n = float(i);
    float phase = n * 2.4 + time * (0.25 + n * 0.02);
    float arc = dot(dir, vec2(cos(phase), sin(phase)));
    float wave = sin(arc * 4.0 + phase + gap * 5.0);
    float d = gap - (0.03 + n * 0.015) * (1.1 + wave);
    light += (0.5 + 0.5 * arc) / (1.0 + 260.0 * abs(d));
  }
  float flare = 0.55 + 0.45 * sin(time + 3.0 * dir.y + dir.x);
  return light * 0.55 + (0.45 + flare) / (1.0 + 55.0 * abs(gap));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 size = iResolution.xy;
  float unit = min(size.x, size.y);
  float time = iTime * drift;
  // Leave room for the editor and controls on wide screens.
  float wide = smoothstep(0.6, 0.95, size.x / size.y);
  vec2 center = size * vec2(0.5 + 0.05 * wide, 0.5);
  float disc = radius * mix(1.0, min(1.0, 0.65 * size.x / unit), wide);
  if (iMouse.z > 0.0) center = iMouse.xy;

  vec2 delta = (fragCoord - center) / unit;
  float r = max(length(delta), 0.0001);
  vec2 dir = delta / r;
  float edge = r - disc;
  if (edge < -2.0 / unit) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float gap = edge / max(disc, 0.001);

  // Bend starlight around the dark disc.
  float pull = disc * disc / r;
  vec2 sky = fragCoord / unit - dir * pull;
  float stars = dust(sky * 38.0 - time * 0.5, 38.0 / unit);
  stars += dust(sky * 94.0 - time, 94.0 / unit);
  float px = ROWS / unit;
  vec2 p = sky * ROWS;
  p.y -= time;

  vec2 cell = floor(p);
  vec2 at[9];
  for (int i = 0; i < 9; i++) {
    at[i] = home(cell + vec2(i % 3, i / 3) - 1.0);
  }

  float lines = 0.0, diamonds = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i != 4) lines += link(p, at[4], at[i], px);
    vec2 id = cell + vec2(i % 3, i / 3) - 1.0;
    float size = mix(0.012, 0.055, hash(id + 0.5).x);
    diamonds += diamond(p, at[i], size, px);
  }
  lines += link(p, at[1], at[3], px) + link(p, at[1], at[5], px);
  lines += link(p, at[7], at[3], px) + link(p, at[7], at[5], px);

  float field = diamonds + links * lines + 0.65 * stars;
  float rim = corona(dir, gap, time) * smoothstep(0.0, 0.04, radius);
  float light = field * smoothstep(0.0, 0.08, gap) + rim;
  light *= smoothstep(-2.0 / unit, 0.0, edge);
  fragColor = vec4(vec3(light), 1.0);
}
