#version 300 es
precision mediump float;

in vec3 v_color;
out vec4 color;

// A circular sprite with a soft edge
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float a = max(1.0 - dot(p, p), 0.0);
  color = vec4(v_color * a, 1.0);
}
