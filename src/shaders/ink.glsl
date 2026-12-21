// Ink: drops on still water, the way paper is
// marbled. Each new drop pushes the older rings
// outwards. Nothing is stored: a pixel works
// back through the drops to find its colour.
// Press and drag to twist the rings.
uniform float flow; // @slider 0 2 0.6
uniform float twist; // @slider 0 2 0.7
uniform float size; // @slider 0.1 0.4 0.22
uniform vec3 accent; // @color 0.72 0.31 0.14

const float DROPS = 30.0;
const float SECONDS = 1.2;

vec2 hash(float n) {
  vec3 p = n * vec3(0.1031, 0.1030, 0.0973);
  p = fract(p);
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = vec4(0.0, 0.0, 0.0, 1.0);
  vec2 p = (fragCoord - iFocus.xy) / iFocus.z;
  // No drop has spread further than this
  if (length(p) > 1.0 + 4.0 * size + 0.5 * flow) return;

  // A whirl turns the sheet, most at its centre
  vec2 whirl = 0.5 * vec2(
    cos(iTime * 0.17), sin(iTime * 0.23));
  if (iMouse.xy != vec2(0.0)) {
    whirl = (iMouse.xy - iFocus.xy) / iFocus.z;
  }
  vec2 off = p - whirl;
  float turn = exp(-2.2 * dot(off, off));
  turn *= 2.6 * twist;
  float c = cos(turn), s = sin(turn);
  p = whirl + mat2(c, s, -s, c) * off;

  float now = iTime / SECONDS + 60.0;
  vec3 colour = vec3(0.0);
  float clear = 1.0;
  for (float i = 0.0; i < DROPS; i++) {
    float n = floor(now) - i;
    float age = now - n;
    // Undo the drift since the next drop fell
    vec2 wave = vec2(3.1, 2.7) * p.yx;
    wave += vec2(0.11, -0.13) * n;
    p -= 0.045 * flow * min(age, 1.0) * sin(wave);

    // Six drops on one spot, then on to the next
    float spot = floor(n / 6.0) * 2.4;
    vec2 at = 0.25 * vec2(cos(spot), sin(spot));
    vec2 d = p - at;
    float far = length(d) + 0.0001;
    vec2 seed = hash(n);
    float r = size * (0.8 + 0.4 * seed.x);
    r *= sqrt(smoothstep(0.0, 2.0, age)) + 0.001;

    // The edge is a pixel wide, and ink squeezed
    // much thinner than a pixel drops out
    float soft = fwidth(far) + 0.0001;
    float inside = smoothstep(r + soft, r - soft, far);
    inside *= smoothstep(0.7 * r, 0.2 * r, soft);

    // Every other drop is clear water
    if (mod(n, 2.0) == 1.0) {
      vec3 ink = vec3(0.82, 0.8, 0.76);
      ink *= 0.35 + 0.65 * seed.x;
      if (seed.y > 0.75) ink = accent;
      // Pigment gathers at the rim of a drop
      float rim = min(far / r, 1.0);
      ink *= 0.1 + 0.9 * rim * rim * rim;
      ink *= smoothstep(DROPS, 0.6 * DROPS, i);
      colour += clear * inside * ink;
    }
    clear *= 1.0 - inside;
    if (clear < 0.004) break;
    // Undo the push this drop gave the others
    float push = 1.0 - r * r / (far * far);
    p = at + d * sqrt(max(push, 0.0));
  }
  fragColor.rgb = pow(colour, vec3(0.4545));
}
