#version 300 es
// Carries the points across a change of count. Drawn with one instance per
// point to split each into several, or with a wide stride to keep one in several.
precision highp float;

layout(location = 0) in vec4 a_state;

uniform float u_spread;

out vec4 v_state;

void main() {
  v_state = a_state;
  // Points split from one another start a hair apart, or they would never separate
  float angle = float(gl_InstanceID) * 2.4 + float(gl_VertexID);
  v_state.xy += u_spread * sqrt(float(gl_VertexID)) * vec2(cos(angle), sin(angle));
  gl_Position = vec4(0.0);
}
