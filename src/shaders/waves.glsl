// Waves: rings from three sources crossing on
// dark water. Where crests meet, the surface is
// steep and catches the light. Press and drag to
// move one source, and a second mirrors it.
uniform float frequency; // @slider 10 60 26
uniform float height; // @slider 0 2 1
uniform vec3 tint; // @color 0.82 0.8 0.76

// The slope (xy) and height (z) of the rings
// round one source. They weaken as they spread.
vec3 rings(vec2 p, vec2 at, float f, float t) {
  vec2 d = p - at;
  float r = length(d) + 0.0001;
  float fade = exp(-0.4 * r) * smoothstep(0.0, 0.12, r);
  float phase = r * f - t;
  vec2 slope = cos(phase) * f * d / r;
  return fade * vec3(slope, sin(phase));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - iFocus.xy) / iFocus.z;

  // Two sources circle the third until one is moved
  vec2 at = 0.75 * vec2(
    cos(iTime * 0.21), sin(iTime * 0.34));
  if (iMouse.xy != vec2(0.0)) {
    at = (iMouse.xy - iFocus.xy) / iFocus.z;
  }
  float f = frequency, t = 2.5 * iTime;
  vec3 wave = rings(uv, at, f, t);
  wave += rings(uv, -at, 0.8 * f, 0.8 * t);
  wave += rings(uv, vec2(0.0), 1.3 * f, 0.7 * t);

  // The slope tips the surface, and the surface
  // mirrors a long lamp above and a small one low
  vec2 tip = -0.035 * height * wave.xy;
  vec3 normal = normalize(vec3(tip, 1.0));
  vec3 ray = normalize(vec3(0.25 * uv, -1.0));
  vec3 bounce = reflect(ray, normal);
  float over = dot(bounce, vec3(0.42, 0.84, 0.35));
  float lamp = smoothstep(0.5, 0.95, over);
  lamp *= lamp * (1.0 - smoothstep(0.9, 1.02, over));
  float under = dot(bounce, vec3(-0.5, -0.6, 0.62));
  float glint = pow(max(under, 0.0), 40.0);

  vec3 colour = tint * (1.6 * lamp + 0.35 * glint);
  colour += tint * (0.006 + 0.006 * wave.z);
  // Night closes in from the edges
  float night = exp(-0.5 * dot(uv, uv));
  colour = night * pow(colour, vec3(0.4545));
  fragColor = vec4(colour, 1.0);
}
