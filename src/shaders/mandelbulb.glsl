// Mandelbulb: a fractal found by marching rays
// against an estimate of the distance to its
// surface. Its power rises and falls, so the
// shape never settles. Drag to turn it.
uniform float power; // @slider 3 12 8
uniform float breath; // @slider 0 3 1.5
uniform float glow; // @slider 0 2 0.6
uniform float zoom; // @slider 0.6 3 1.1

// x: distance to the surface. y: how near the
// orbit came to the origin, which marks creases.
vec2 bulb(vec3 pos) {
  vec3 z = pos;
  float dr = 1.0, r = length(z), trap = r;
  float n = power + breath * sin(iTime * 0.4);
  for (int i = 0; i < 8; i++) {
    float theta = acos(z.z / r) * n;
    float phi = atan(z.y, z.x) * n;
    float rise = pow(r, n - 1.0);
    dr = rise * n * dr + 1.0;
    z = pos + rise * r * vec3(
      sin(theta) * cos(phi),
      sin(theta) * sin(phi),
      cos(theta));
    r = length(z);
    if (r > 2.0) break;
    trap = min(trap, r);
  }
  return vec2(0.5 * log(r) * r / dr, trap);
}

vec3 normalAt(vec3 p, float size) {
  vec2 e = vec2(size, -size);
  return normalize(
    e.xyy * bulb(p + e.xyy).x +
    e.yyx * bulb(p + e.yyx).x +
    e.yxy * bulb(p + e.yxy).x +
    e.xxx * bulb(p + e.xxx).x);
}

mat2 turn(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, s, -s, c);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - iFocus.xy) / iFocus.z;
  float lens = 3.1 * zoom;
  vec3 eye = vec3(0.0, 0.0, 4.0);
  vec3 ray = normalize(vec3(uv, -lens));
  // The width of a pixel, one unit away
  float pixel = 1.0 / (lens * iFocus.z);

  // Turn the camera, and carry the sun with it
  vec2 drag = 1.5 * iDrag / iFocus.z;
  mat2 pitch = turn(0.5 - drag.y);
  mat2 yaw = turn(0.2 * iTime + drag.x);
  vec3 sun = normalize(vec3(-0.6, 0.6, 0.6));
  eye.yz *= pitch; ray.yz *= pitch; sun.yz *= pitch;
  eye.xz *= yaw; ray.xz *= yaw; sun.xz *= yaw;

  // Only rays that enter the ball around it march
  vec3 colour = vec3(0.0);
  float b = dot(eye, ray);
  float h = b * b - dot(eye, eye) + 1.5;
  if (h > 0.0) {
    float t = -b - sqrt(h), far = -b + sqrt(h);
    vec2 d = vec2(1.0);
    float steps = 0.0;
    for (int i = 0; i < 80 && t < far; i++) {
      d = bulb(eye + ray * t);
      if (d.x < 0.6 * pixel * t) break;
      t += 0.85 * d.x;
      steps += 1.0;
    }
    if (t < far) {
      vec3 p = eye + ray * t;
      vec3 normal = normalAt(p, 0.7 * pixel * t);
      // Night falls across the whole, as on a moon
      float day = dot(normalize(p), sun);
      day = smoothstep(-0.35, 0.75, day);
      float lit = max(dot(normal, sun), 0.0);
      vec3 bounce = reflect(ray, normal);
      float shine = max(dot(bounce, sun), 0.0);
      colour = vec3(0.82, 0.79, 0.74) * day
        * (2.0 * lit + 0.05);
      colour += 0.4 * day * pow(shine, 20.0);
      // Rays that took many steps ran along a
      // crease, where little light gets in
      colour *= exp(-0.045 * steps);
      // Copper glows where the orbit went deep
      float deep = 1.0 - smoothstep(0.5, 0.95, d.y);
      vec3 copper = vec3(1.0, 0.42, 0.18);
      colour *= mix(vec3(1.0), copper, deep);
      colour += glow * deep * deep
        * vec3(0.5, 0.13, 0.03);
    }
  }
  fragColor = vec4(pow(colour, vec3(0.4545)), 1.0);
}
