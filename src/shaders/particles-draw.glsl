#version 300 es
precision highp float;

layout(location = 0) in vec4 a_state; // position.xy, velocity.zw
layout(location = 1) in vec3 a_home; // position.xy, tone
layout(location = 2) in vec3 a_before; // the home before this one

uniform vec4 u_view; // stage = frame * zw + xy
uniform float u_aspect;
uniform float u_size; // backing pixels
uniform float u_alpha;
uniform float u_since; // seconds since the homes last changed
uniform int u_palette; // 0 bone, 1 velocity, 2 spectrum
uniform vec3 u_bone;
uniform vec3 u_teal;
uniform vec3 u_amber;
uniform vec3 u_pink;

out vec3 v_color;

vec3 hsv(float h, float s, float v) {
  vec3 k = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return v * mix(vec3(1.0), k, s);
}

void main() {
  float speed = length(a_state.zw);
  // Tone and hue belong to the home, and turn to the new one's on the way there
  vec3 home = mix(a_before, a_home, smoothstep(0.0, 1.2, u_since));
  float tone = home.z;
  vec3 color = u_bone;
  if (u_palette == 1) {
    // Each colour is a fivefold step in speed
    float t = clamp(log2(max(speed, 1e-5) / 0.02) / log2(5.0), 0.0, 3.0);
    color = t < 1.0 ? mix(u_bone, u_teal, t) : t < 2.0 ? mix(u_teal, u_amber, t - 1.0) : mix(u_amber, u_pink, t - 2.0);
  } else if (u_palette == 2) {
    color = hsv(atan(home.y, home.x + 1e-6) / 6.2831853 + length(home.xy) * 0.3, 0.6, 1.0);
  }
  v_color = color * u_alpha * (tone + 0.8 * smoothstep(0.15, 1.5, speed));
  vec2 stage = a_state.xy * u_view.zw + u_view.xy;
  gl_Position = vec4(stage.x / u_aspect, stage.y, 0.0, 1.0);
  gl_PointSize = u_size * (0.75 + 0.5 * tone);
}
