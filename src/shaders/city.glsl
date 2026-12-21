// City: a tower on every block of an endless
// grid, at night. A ray walks from block to block
// and asks each if its tower is in the way.
// Drag to look around.
uniform float rise; // @slider 0 2 1
uniform float lights; // @slider 0 1 0.4
uniform float haze; // @slider 0 1 0.35

const vec3 BONE = vec3(0.82, 0.8, 0.76);
const vec3 LAMP = vec3(1.0, 0.62, 0.3);
// How far the city can be seen, and how strong
// the lens is
const float SIGHT = 50.0;
const float LENS = 3.9;

float hash(vec2 p) {
  vec3 q = p.xyx * vec3(0.1031, 0.1030, 0.0973);
  q = fract(q);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// Half the width, the height and half the depth
// of a block's tower, tallest in the middle
vec3 tower(vec2 block) {
  float a = hash(block), b = hash(block + 71.0);
  float middle = exp(-0.035 * dot(block, block));
  float tall = 0.35 + 0.9 * a * a;
  tall += 5.5 * middle * b * b;
  tall *= 1.0 + 0.06 * sin(iTime * 0.5 + 40.0 * a);
  tall = max(tall * rise, 0.02);
  return vec3(0.28 + 0.12 * b, tall, 0.28 + 0.12 * a);
}

// Windows on a wall: p is along it and up it, w
// the width of a pixel there
vec3 windows(vec2 p, float w, vec2 block) {
  vec2 bay = vec2(0.08, 0.13);
  vec2 id = floor(p / bay);
  vec2 off = abs(fract(p / bay) - 0.5);
  vec2 soft = w / bay;
  vec2 pane = 1.0 - smoothstep(
    0.32 - soft, 0.32 + soft, off);
  float home = hash(id + block * 17.0);
  float busy = lights * (0.35 + 1.3 * hash(block));
  float on = step(home, busy);
  on *= 0.4 + 0.6 * hash(id + block);
  // Too far off to tell apart, they run together
  float light = mix(pane.x * pane.y * on,
    0.22 * lights, smoothstep(0.3, 1.0, soft.x));
  float warm = 0.25 + 0.6 * hash(id * 3.0 + block);
  return light * mix(BONE, LAMP, warm);
}

// Street light, and cars along the middle of it
vec3 street(vec2 p) {
  vec2 off = abs(fract(p + 0.5) - 0.5);
  vec2 road = floor(p.yx + 0.5);
  vec2 way = sign(fract(road * 0.5) - 0.25);
  vec2 car = fract(0.5 * p + 0.15 * iTime * way
    + 0.37 * road);
  vec2 beam = exp(-900.0 * off.yx * off.yx);
  beam *= exp(-30.0 * car);
  float near = min(off.x, off.y);
  float light = 0.35 * exp(-9.0 * near);
  return lights * LAMP * (light + 2.0 * (beam.x + beam.y));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - iFocus.xy) / iFocus.z;

  // Circle the middle of the city, looking in
  vec2 drag = iDrag / iFocus.z;
  float yaw = 0.65 + 0.04 * iTime - drag.x;
  float pitch = 0.75 - 0.68 * cos(0.85 - drag.y);
  vec3 back = vec3(cos(pitch) * sin(yaw),
    sin(pitch), cos(pitch) * cos(yaw));
  vec3 eye = vec3(0.5, 1.7, 0.5) + 19.0 * back;
  vec3 right = vec3(cos(yaw), 0.0, -sin(yaw));
  vec3 up = cross(back, right);
  vec3 ray = normalize(
    uv.x * right + uv.y * up - LENS * back);

  // Skip the empty air: start where the ray drops
  // below the rooftops, which stand high only near
  // the middle, and stop at the ground
  float down = min(ray.y, -0.00001);
  float ground = -eye.y / down;
  float far = min(ground, SIGHT);
  float high = (7.0 * rise + 0.5 - eye.y) / down;
  float low = (1.4 * rise + 0.1 - eye.y) / down;
  float level = length(ray.xz);
  float along = -dot(eye.xz, ray.xz) / level;
  float miss = length(eye.xz + ray.xz * along / level);
  if (miss < 10.0) {
    float rim = along - sqrt(100.0 - miss * miss);
    low = min(low, rim / level);
  }
  float t = max(max(high, low), 0.0);

  // t is where the ray enters a block, and next
  // where it will leave on either axis
  vec3 per = 1.0 / ray;
  vec2 block = floor((eye + ray * t).xz);
  vec2 stride = sign(ray.xz);
  vec2 next = block + max(stride, 0.0);
  next = (next - eye.xz) * per.xz;
  vec3 size, mid, normal;
  float hit = -1.0;
  for (int i = 0; i < 70 && t < far; i++) {
    size = tower(block);
    mid = vec3(block.x + 0.5, 0.0, block.y + 0.5);
    vec3 a = (mid - eye) * per, b = abs(per) * size;
    vec3 enter = a - b, leave = a + b;
    float first = max(enter.x, max(enter.y, enter.z));
    float last = min(leave.x, min(leave.y, leave.z));
    if (first < last && first > 0.0) {
      hit = first;
      normal = step(vec3(first), enter);
      break;
    }
    vec2 go = next.x < next.y
      ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    t = min(next.x, next.y);
    next += go * abs(per.xz);
    block += go * stride;
  }

  vec3 colour = vec3(0.0);
  float end = far;
  if (hit > 0.0) {
    end = hit;
    vec3 p = eye + ray * hit;
    float w = hit / (LENS * iFocus.z);
    vec3 rim = size - abs(p - mid);
    // A little moonlight, more from the street
    vec3 shade = vec3(0.004, 0.007, 0.002);
    colour = BONE * dot(normal, shade);
    colour += lights * 0.1 * LAMP * exp(-3.5 * p.y);
    float edge = min(rim.x, rim.z);
    if (normal.y < 0.5) {
      float side = normal.x > 0.5 ? p.z : p.x;
      float room = normal.x > 0.5 ? rim.z : rim.x;
      if (room > 0.03 && rim.y > 0.06) {
        vec2 wall = block + 9.0 * normal.x;
        colour += windows(vec2(side, p.y), w, wall);
      }
      edge = rim.y;
    }
    // A pale line round every roof
    float line = 1.0 - smoothstep(0.0, 1.5, edge / w);
    colour += 0.35 * BONE * line * exp(-0.05 * hit);
  } else if (ground < SIGHT) {
    colour = street((eye + ray * ground).xz);
  }

  // Haze holds the light of the streets, and hides
  // where the city stops
  float height = max(eye.y + ray.y * end, 0.0);
  vec3 air = mix(BONE, LAMP, 0.5);
  air *= 0.004 + 0.06 * exp(-0.35 * height);
  colour *= 1.0 - smoothstep(0.6 * SIGHT, SIGHT, end);
  float thick = 1.0 - exp(-0.0022 * haze * end * end);
  if (hit < 0.0 && ground >= SIGHT) {
    thick = min(1.4 * haze, 1.0);
    air *= exp(-9.0 * max(ray.y, 0.0));
  }
  colour = mix(colour, air, thick);
  fragColor = vec4(pow(colour, vec3(0.4545)), 1.0);
}
