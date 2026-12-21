// Hello sphere: the smallest raymarcher, and the
// one to start changing. Step along a ray until
// the surface is close, then light what it hit.
// Press and drag to move the light.
uniform float rings; // @slider 0 80 46
uniform float depth; // @slider 0 1 0.5
uniform vec3 tint; // @color 0.84 0.82 0.78

// How far p is from a sphere with grooves in it
float map(vec3 p) {
  float lean = 0.5 * sin(0.3 * iTime + 1.0);
  vec3 axis = normalize(vec3(lean, 1.0, 0.6));
  float groove = depth * sin(rings * dot(p, axis));
  return length(p) - 1.0 - groove / 60.0;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - iFocus.xy) / iFocus.z;
  vec3 eye = vec3(0.0, 0.0, 6.0);
  vec3 ray = normalize(vec3(uv, -4.0));

  // The light circles until it is moved
  float turn = 0.4 * iTime + 0.9;
  vec3 light = vec3(1.25 * cos(turn),
    1.1 * sin(turn), 0.75 + 0.6 * sin(turn));
  if (iMouse.xy != vec2(0.0)) {
    vec2 at = (iMouse.xy - iFocus.xy) / iFocus.z;
    light = vec3(1.2 * at, 1.3);
  }

  float t = 4.8;
  for (int i = 0; i < 70 && t < 7.0; i++) {
    float d = map(eye + ray * t);
    if (d < 0.001) break;
    t += 0.6 * d;
  }

  vec3 colour = vec3(0.0);
  if (t < 7.0) {
    vec3 p = eye + ray * t;
    vec2 e = vec2(0.002, 0.0);
    vec3 normal = normalize(vec3(
      map(p + e.xyy) - map(p - e.xyy),
      map(p + e.yxy) - map(p - e.yxy),
      map(p + e.yyx) - map(p - e.yyx)));
    vec3 l = light - p;
    float near = 1.0 / (0.3 + dot(l, l));
    l = normalize(l);
    float lit = max(dot(normal, l), 0.0);
    vec3 bounce = reflect(ray, normal);
    float shine = max(dot(bounce, l), 0.0);
    // A faint fill, so the night side keeps its shape
    colour = tint * (pow(lit, 1.5) + 0.05);
    colour += 0.5 * lit * pow(shine, 24.0);
    // Fade where the surface turns edge on
    float facing = dot(normal, -ray);
    colour *= near * smoothstep(0.0, 0.3, facing);
  }

  // The light itself, unless the sphere hides it
  float reach = dot(light - eye, ray);
  if (reach < t || t >= 7.0) {
    float miss = length(eye + ray * reach - light);
    float glow = 0.0015 / (miss * miss + 0.001);
    glow *= 1.0 - smoothstep(0.0, 1.0, miss);
    colour += glow;
  }
  colour = 1.0 - exp(-1.4 * colour);
  fragColor = vec4(pow(colour, vec3(0.4545)), 1.0);
}
