#version 300 es
// One simulation step. Reads a point's state, writes the next one through
// transform feedback. Units: the frame the shape sits in is about 2 tall, y up.
precision highp float;

layout(location = 0) in vec4 a_state; // position.xy, velocity.zw
layout(location = 1) in vec3 a_home; // position.xy, tone

uniform float u_dt;
uniform float u_time;
uniform float u_spring;
uniform float u_flow;
uniform float u_drag;
uniform float u_free; // 1 when no spring holds the points
uniform float u_since; // seconds since the homes last changed
uniform int u_stride;
uniform mat2 u_shape;
uniform vec4 u_view; // stage = frame * zw + xy
uniform vec2 u_bounds;
uniform int u_pointerCount;
uniform vec4 u_pointers[5]; // where each is, then where it was a frame ago
uniform float u_force[5]; // positive pushes, negative pulls
uniform float u_reach;
uniform float u_scatter;
uniform vec2 u_scatterCenter;

out vec4 v_state;

const float TAU = 6.2831853;

// The same point keeps the same number when the count changes
float seedOf(int index) {
  uint n = uint(index * u_stride) * 747796405u + 2891336453u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967295.0;
}

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

// Curl of 2D simplex noise whose gradients turn with time, from the analytic
// derivative. Divergence free: no sources, no sinks, so points do not clump.
vec2 curl(vec2 p, float turn) {
  const float G = 0.211324865405187;
  vec2 i = floor(p + (p.x + p.y) * 0.366025403784439);
  vec2 a = p - i + (i.x + i.y) * G;
  vec2 o = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 b = a - o + G;
  vec2 c = a - 1.0 + 2.0 * G;
  i = mod(i, 289.0);
  vec3 n = permute(permute(i.y + vec3(0.0, o.y, 1.0)) + i.x + vec3(0.0, o.x, 1.0));
  // Each gradient turns at its own rate, so the field never repeats
  vec3 angle = n * (TAU / 289.0) + turn * (0.6 + 0.8 * fract(n * 0.137));
  vec3 gx = cos(angle), gy = sin(angle);
  vec3 x = vec3(a.x, b.x, c.x), y = vec3(a.y, b.y, c.y);
  vec3 t = max(0.5 - x * x - y * y, 0.0);
  vec3 t3 = t * t * t, t4 = t3 * t;
  vec3 k = 8.0 * t3 * (gx * x + gy * y);
  return 70.0 * vec2(dot(t4, gy) - dot(k, y), dot(k, x) - dot(t4, gx));
}

void main() {
  vec2 pos = a_state.xy;
  vec2 vel = a_state.zw;
  float seed = seedOf(gl_VertexID);

  // Points set off for new homes one after another, not all at once
  float released = smoothstep(0.0, 0.5, u_since - 0.6 * seed);
  vec2 acc = 4.0 * u_spring * released * (u_shape * a_home.xy - pos);

  // Most points barely stir. A few hang loose, ever fewer the further they stray.
  float drift = mix(0.05 + 0.12 * u_flow + 8.0 * pow(seed, 10.0), 2.4, u_free);
  acc += 0.1 * drift * u_flow * curl(pos * 1.5, u_time * 0.5);
  acc -= 2.0 * u_drag * vel;

  for (int i = 0; i < 5; i++) {
    if (i >= u_pointerCount) break;
    // Distance to the path the pointer took, so a fast flick leaves no gaps
    vec2 path = u_pointers[i].xy - u_pointers[i].zw;
    vec2 d = pos - u_pointers[i].zw;
    d -= path * clamp(dot(d, path) / max(dot(path, path), 1e-9), 0.0, 1.0);
    float r = max(length(d), 1e-4);
    float k = max(1.0 - r / u_reach, 0.0);
    vec2 around = vec2(-d.y, d.x);
    if (u_force[i] > 0.0) {
      acc += u_force[i] * 60.0 * k * k * (d + 0.32 * around) / r;
    } else {
      // A whirlpool: each point is drawn to an orbit of its own and carried round
      float orbit = u_reach * (0.08 + 0.6 * sqrt(fract(seed * 17.0)));
      vec2 current = around / r * 0.35 / sqrt(r / u_reach + 0.1) + d / r * 2.5 * (orbit - r) / u_reach;
      acc -= u_force[i] * 12.0 * smoothstep(0.0, 0.5, k) * (current - vel);
    }
  }

  if (u_scatter > 0.0) {
    vec2 d = pos - u_scatterCenter;
    vel += d / max(length(d), 1e-4) * u_scatter * (0.5 + seed);
  }

  vel += acc * u_dt;
  pos += vel * u_dt;

  // With no spring there is nothing to bring strays back: wrap off screen
  if (u_free == 1.0) {
    vec2 stage = pos * u_view.zw + u_view.xy;
    pos += (mod(stage + u_bounds, 2.0 * u_bounds) - u_bounds - stage) / u_view.zw;
  }

  v_state = vec4(pos, vel);
  gl_Position = vec4(0.0);
}
