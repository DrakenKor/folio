// Fluid: the last of seven passes. The six before
// it left two textures: how much dye is in each
// cell, and which way the fluid there is moving.
// This one lights the dye as if it stood up from
// the page. Move the pointer to stir.
uniform sampler2D dye;
uniform sampler2D velocity;
uniform float relief; // @slider 0 2 1
uniform bool velocityPalette; // @toggle false

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float ink = texture(dye, uv).x;

  // The slope of the dye tips it to the lamp
  vec2 e = 1.5 / vec2(textureSize(dye, 0));
  vec2 slope = vec2(
    texture(dye, uv + vec2(e.x, 0.0)).x
      - texture(dye, uv - vec2(e.x, 0.0)).x,
    texture(dye, uv + vec2(0.0, e.y)).x
      - texture(dye, uv - vec2(0.0, e.y)).x);
  vec3 normal = normalize(
    vec3(-5.0 * relief * slope, 1.0));
  vec3 lamp = normalize(vec3(-0.5, 0.7, 0.8));
  float lit = max(dot(normal, lamp), 0.0);
  float shine = pow(lit, 24.0);

  vec3 colour = vec3(0.82, 0.8, 0.76);
  if (velocityPalette) {
    // Copper one way and slate the other, fading in
    // with speed
    vec2 v = texture(velocity, uv).xy;
    float way = v.x / (length(v) + 0.001);
    vec3 copper = vec3(0.95, 0.42, 0.18);
    vec3 slate = vec3(0.3, 0.5, 0.72);
    vec3 hue = mix(slate, copper, 0.5 + 0.5 * way);
    float pace = smoothstep(0.0, 40.0, length(v));
    colour = mix(colour, hue, pace);
  }
  float body = 1.0 - exp(-1.1 * ink);
  float shade = mix(1.0, 0.25 + 1.1 * lit, body);
  colour *= body * shade;
  colour += 0.25 * relief * shine * body * body;
  fragColor = vec4(pow(colour, vec3(0.7)), 1.0);
}
