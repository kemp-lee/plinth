import { AGX_GLSL } from "./folded-strip.js";

export const GALLERY_PLATE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;

uniform mat4 uViewProj;

out vec3 vWorldPos;

void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const GALLERY_PLATE_FS = `#version 300 es
precision highp float;

${AGX_GLSL}

uniform mat4 uHeroLens;
uniform mat4 uWideLens;
uniform sampler2D uStudio;
uniform sampler2D uRoom;
uniform float uRoomBlend;
uniform int uIsRabbet;
uniform float uFrameDepth;

in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  if (uIsRabbet == 1) {
    // Smooth depth ambient occlusion along recessed rabbet walls (-frameDepth .. -0.005)
    float t = clamp((-vWorldPos.y - 0.005) / max(0.001, uFrameDepth - 0.005), 0.0, 1.0);
    vec3 col = mix(vec3(0.022, 0.022, 0.024), vec3(0.058, 0.060, 0.064), t);
    fragColor = vec4(linearToSrgb(col), 1.0);
    return;
  }

  vec4 h = uHeroLens * vec4(vWorldPos, 1.0);
  vec2 huv = h.xy / h.w * vec2(0.5, -0.5) + 0.5;
  vec4 w = uWideLens * vec4(vWorldPos, 1.0);
  vec2 wuv = w.xy / w.w * vec2(0.5, -0.5) + 0.5;

  float edge = min(min(huv.x, huv.y), min(1.0 - huv.x, 1.0 - huv.y));
  float blend = max(uRoomBlend, 1.0 - smoothstep(0.0, 0.03, edge));
  vec3 studioCol = texture(uStudio, clamp(huv, 0.0, 1.0)).rgb;
  vec3 roomCol = texture(uRoom, clamp(wuv, 0.0, 1.0)).rgb;
  fragColor = vec4(linearToSrgb(mix(studioCol, roomCol, blend)), 1.0);
}
`;

export const GALLERY_PRINT_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;

uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec2 vUv;

void main() {
  vWorldPos = aPos;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const GALLERY_PRINT_FS = `#version 300 es
precision highp float;

${AGX_GLSL}

uniform sampler2D uArtwork;
uniform sampler2D uIrradiance;
uniform float uFrameIndex;
uniform float uFrameCount;
uniform vec3 uIrradTile;       // tileW, tileH, gutterPx
uniform float uIrradianceScale;
uniform vec3 uEyePos;
uniform vec3 uNormal;
uniform vec4 uPaperSpec;
uniform float uVibrancy;

in vec3 vWorldPos;
in vec2 vUv;
out vec4 fragColor;

void main() {
  vec3 base = texture(uArtwork, vUv).rgb;

  vec2 tileSz = uIrradTile.xy;
  float gutter = uIrradTile.z;
  vec2 cell = tileSz + 2.0 * gutter;
  vec2 total = vec2(cell.x * uFrameCount, cell.y);
  vec2 irradUV = (vec2(uFrameIndex * cell.x + gutter, gutter) + clamp(vUv, 0.0, 1.0) * tileSz) / total;

  vec3 e = texture(uIrradiance, irradUV).rgb;
  vec3 shade = max(vec3(0.004), (e * e) * uIrradianceScale);

  // Subtle cotton rag micro-grain attenuated by pixel footprint
  float grainFade = 1.0 - smoothstep(0.001, 0.007, length(fwidth(vUv)));
  float grain = 1.0 + paperMicroGrain(vUv) * 0.012 * grainFade;

  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 N = normalize(uNormal);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, uPaperSpec.w) * uPaperSpec.z;
  vec3 spec = vec3(uPaperSpec.x + uPaperSpec.y * clamp(shade.g, 0.0, 1.4)) + fresnel * shade * 0.25;

  vec3 reflected = (base * grain) * shade + spec;
  fragColor = vec4(agxTonemap(applyVibrancy(reflected, uVibrancy)), 1.0);
}
`;

export const GALLERY_GLAZE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;

uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec2 vUv;

void main() {
  vWorldPos = aPos;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const GALLERY_GLAZE_FS = `#version 300 es
precision highp float;

${AGX_GLSL}

uniform sampler2D uGlazeRefl;
uniform vec3 uEyePos;
uniform vec3 uNormal;
uniform float uGlazeIor;
uniform float uGlazeIntensity;
uniform float uParallaxGain;
uniform vec3 uGlazeTint;
uniform vec4 uWorldSpan; // xMin, xSpan, zMin, zSpan
uniform vec2 uParallaxShift;
uniform float uHoverBoost;

in vec3 vWorldPos;
in vec2 vUv;
out vec4 fragColor;

void main() {
  if (uGlazeIntensity <= 0.001 && uHoverBoost <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 N = normalize(uNormal);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 R = reflect(-V, N);

  // Continuous world-space triptych coordinate shifted smoothly by reflection ray + calm pointer glide
  float wx = (vWorldPos.x - uWorldSpan.x) / max(0.01, uWorldSpan.y);
  float wz = 1.0 - (vWorldPos.z - uWorldSpan.z) / max(0.01, uWorldSpan.w);
  vec2 glideShift = vec2(R.x, -R.z) * uParallaxGain + vec2(uParallaxShift.x * 0.11, -uParallaxShift.y * 0.06);
  vec2 reflUV = clamp(vec2(wx, wz) + glideShift, 0.01, 0.99);
  vec3 env = texture(uGlazeRefl, reflUV).rgb;

  // Physical Schlick Fresnel plus gentle museum normal-incidence reflection visibility
  float f0 = pow((uGlazeIor - 1.0) / (uGlazeIor + 1.0), 2.0);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);

  // Soft diagonal gallery highlight sweep responding smoothly to pointer parallax even with minimal wall motion
  float diag = clamp(0.5 + 0.5 * sin((wx * 2.05 - wz * 0.85 + R.x * 2.2 + uParallaxShift.x * 0.34) * 3.14159), 0.0, 1.0);
  float sheen = mix(0.055, 0.25, smoothstep(0.30, 0.94, diag)) + fresnel * 1.4;

  // Delicate top-inner glazing edge catchlight + tactile hover frame rim highlight
  float topEdge = (1.0 - smoothstep(0.0, 0.014, vUv.y)) * 0.14;
  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float hoverRim = (1.0 - smoothstep(0.0, 0.018, edgeDist)) * 0.22 * uHoverBoost;
  float hoverLift = 0.055 * uHoverBoost;

  float baseAlpha = clamp((sheen * 0.55 + topEdge) * uGlazeIntensity, 0.0, 0.42);
  float alpha = clamp(baseAlpha + hoverLift + hoverRim, 0.0, 0.48);
  vec3 reflCol = linearToSrgb(env * uGlazeTint) * baseAlpha + vec3(0.96, 0.96, 0.94) * (hoverLift * 0.45 + hoverRim * 0.72);
  fragColor = vec4(reflCol, alpha * 0.45);
}
`;
