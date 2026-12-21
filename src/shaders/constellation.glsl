// Constellation: drifting diamonds, the lines
// between near neighbours, and an eclipse that
// bends the sky behind it. Drag the eclipse.
uniform float radius; // @slider 0 1 0.64
uniform float links; // @slider 0 1 0.45
uniform float dust; // @slider 0 2 1

// Cells along the short side of the canvas
const float ROWS = 12.0;

// Turns a small step across the sky into the step
// it makes on the screen, in pixels
mat2 lens;

vec2 hash(vec2 cell) {
  vec3 p = cell.xyx * vec3(0.1031, 0.1030, 0.0973);
  p = fract(p);
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy);
}

// Where the diamond that lives in this cell is now
vec2 home(vec2 cell) {
  vec2 seed = hash(cell);
  vec2 phase = 0.4 * iTime * (0.5 + seed);
  phase += 6.2831 * seed;
  return cell + 0.5 + 0.4 * sin(phase);
}

float diamond(vec2 p, vec2 at, float size) {
  vec2 d = abs(lens * (p - at));
  float gap = d.x + d.y - size;
  return 1.0 - smoothstep(-1.0, 1.0, gap);
}

// A thin line from a to b, fading as they part
float link(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float along = dot(pa, ba) / dot(ba, ba);
  vec2 off = pa - ba * clamp(along, 0.0, 1.0);
  float gap = length(lens * off);
  float near = 1.0 - smoothstep(0.5, 1.1, length(ba));
  return near * (1.0 - smoothstep(0.2, 1.4, gap));
}

// One star to a cell: most faint, a few bright
float stars(vec2 p, float scale) {
  vec2 cell = floor(p);
  vec2 at = 0.2 + 0.6 * hash(cell);
  vec2 d = lens * (fract(p) - at) / scale;
  float shine = pow(hash(cell + 0.5).y, 4.0);
  float size = 0.6 + 0.8 * shine;
  return shine * exp(-dot(d, d) / (size * size));
}

// Sixteen strands of light wound round the disc
float corona(vec2 dir, float gap, float time) {
  float light = 0.0;
  for (int i = 0; i < 16; i++) {
    float n = float(i);
    float turn = n * 2.4 + time * (0.25 + n * 0.02);
    vec2 side = vec2(cos(turn), sin(turn));
    float arc = dot(dir, side);
    float wave = sin(arc * 4.0 + turn + gap * 5.0);
    float at = (0.03 + n * 0.015) * (1.1 + wave);
    float lit = 0.5 + 0.5 * arc;
    light += lit / (1.0 + 260.0 * abs(gap - at));
  }
  float flare = sin(time + 3.0 * dir.y + dir.x);
  flare = 1.0 + 0.45 * flare;
  return 0.55 * light + flare / (1.0 + 55.0 * gap);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 size = iResolution.xy;
  float cell = min(size.x, size.y) / ROWS;
  float time = 0.4 * iTime;
  float disc = radius * iFocus.z;
  vec2 center = iFocus.xy;
  if (iMouse.xy != vec2(0.0)) center = iMouse.xy;

  vec2 delta = fragCoord - center;
  float r = max(length(delta), 0.001);
  vec2 dir = delta / r;
  fragColor = vec4(0.0, 0.0, 0.0, 1.0);
  if (r < disc - 1.0) return;

  // Bend the sky round the disc. Places move, but a
  // star stays a point until it is close to the rim.
  float pull = disc * disc / (r * r);
  vec2 p = (fragCoord - delta * pull) / cell;
  vec2 side = vec2(-dir.y, dir.x);
  float thin = cell / (1.0 + pull);
  float wide = cell / max(1.0 - pull, 0.12);
  lens = thin * outerProduct(dir, dir)
    + wide * outerProduct(side, side);

  float light = stars(p * 3.0 - time * 0.5, 3.0);
  light += 0.8 * stars(p * 6.5 - time, 6.5);
  light *= dust;

  // The nine nearest diamonds, then their links
  p.y -= time;
  vec2 here = floor(p);
  vec2 at[9];
  for (int i = 0; i < 9; i++) {
    vec2 id = here + vec2(i % 3, i / 3) - 1.0;
    at[i] = home(id);
    float big = mix(0.012, 0.055, hash(id + 0.5).x);
    light += diamond(p, at[i], max(big * cell, 1.2));
  }
  float lines = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i != 4) lines += link(p, at[4], at[i]);
  }
  lines += link(p, at[1], at[3]);
  lines += link(p, at[1], at[5]);
  lines += link(p, at[7], at[3]);
  lines += link(p, at[7], at[5]);
  light += links * lines;

  if (disc > 1.0) {
    float gap = max(r - disc, 0.0) / disc;
    light *= smoothstep(0.0, 0.08, gap);
    light += corona(dir, gap, time);
  }
  light *= smoothstep(-1.0, 1.0, r - disc);
  fragColor.rgb = vec3(light);
}
