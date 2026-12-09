/**
 * Shared analytical AgX view transform (Troy Sobotka / Benjaminsen, MIT)
 * matching blender/core/atlas.py agx_tonemap_srgb() bit-for-bit.
 * Note: agxTonemap() already outputs display-encoded sRGB in [0, 1].
 */
export const AGX_GLSL = `
vec3 linearToSrgb(vec3 x) {
  x = max(x, vec3(0.0));
  return mix(12.92 * x, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), x));
}

vec3 applyVibrancy(vec3 linearRgb, float amount) {
  if (amount <= 0.0001) return linearRgb;
  float luma = dot(linearRgb, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(luma), linearRgb, 1.0 + amount), vec3(0.0));
}

vec3 agxTonemap(vec3 linearRgb) {
  const mat3 agxInset = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxOutset = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );

  vec3 val = agxInset * max(linearRgb, vec3(0.0));
  val = max(val, vec3(1e-10));
  val = log2(val);
  val = clamp((val - (-12.47393)) / (4.026069 - (-12.47393)), 0.0, 1.0);

  vec3 v2 = val * val;
  vec3 v4 = v2 * v2;
  val = 15.5 * v4 * v2
      - 40.14 * v4 * val
      + 31.96 * v4
      - 6.868 * v2 * val
      + 0.4298 * v2
      + 0.1191 * val
      - 0.00232;

  return clamp(agxOutset * val, 0.0, 1.0);
}

float paperMicroGrain(vec2 uv) {
  vec2 p = floor(uv * vec2(520.0, 420.0));
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z) - 0.5;
}
`;

export const FOLDED_STRIP_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aOriginal;
layout(location = 2) in vec2 aSt;
layout(location = 3) in vec3 aNormal;
layout(location = 4) in vec3 aRefA;
layout(location = 5) in vec3 aRefB;

uniform mat4 uLens;
uniform vec4 uPhoto;
uniform vec3 uWeightA[4];
uniform vec3 uWeightB[4];
uniform vec2 uZoneBlend[4];
uniform vec2 uRail[RAIL_SAMPLE_COUNT];
uniform float uHalfWidth;
uniform vec4 uVisParams; // x: normalBiasM, y: minDistanceM, z: selfExcludeMarginQ, w: ambientFloor
uniform vec3 uProxyDirs[PROXY_LIGHT_COUNT];
uniform float uProxyWeights[PROXY_LIGHT_COUNT];
uniform int uMaterial;

out vec3 vOriginal;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vSt;
out float vResidual;
out vec3 vBlendA;
out vec3 vBlendB;

float visibility(vec3 point, vec3 face, float q) {
  vec2 n = normalize(face.yz + vec2(1e-7));
  vec2 t = vec2(n.y, -n.x);
  vec2 p = point.yz + n * uVisParams.x;
  float open = 1.0;
  for (int f = 0; f < FOLD_COUNT; f++) {
    if (q > float(f) - uVisParams.z && q < float(f + 1) + uVisParams.z) continue;
    float cover = 0.0;
    for (int k = 0; k < 2; k++) {
      int i = 2 * f + k;
      vec2 a = uRail[i] - p;
      vec2 b = uRail[i + 1] - p;
      float ha = dot(a, n);
      float hb = dot(b, n);
      if (max(ha, hb) <= 0.0) continue;
      vec2 e = b - a;
      vec2 nearPt = a + e * clamp(-dot(a, e) / max(1e-10, dot(e, e)), 0.0, 1.0);
      float distance = max(uVisParams.y, length(nearPt));
      float sa = ha <= 0.0 ? sign(dot(a, t)) : dot(a, t) / max(1e-6, length(a));
      float sb = hb <= 0.0 ? sign(dot(b, t)) : dot(b, t) / max(1e-6, length(b));
      vec2 widths = max(vec2(0.0), vec2(uHalfWidth - point.x, uHalfWidth + point.x));
      vec2 finite = widths / sqrt(widths * widths + distance * distance);
      cover += 0.25 * abs(sa - sb) * (finite.x + finite.y);
    }
    open *= 1.0 - clamp(cover, 0.0, 0.9999);
  }
  return open;
}

float incident(vec3 n) {
  float sum = 0.39;
  for (int i = 0; i < PROXY_LIGHT_COUNT; i++) {
    sum += uProxyWeights[i] * max(0.0, dot(n, normalize(uProxyDirs[i])));
  }
  return sum;
}

void main() {
  vOriginal = aOriginal;
  vWorldPos = aPos;
  vWorldNormal = aNormal;
  vSt = aSt;

  bool sheet = (uMaterial == 2 || uMaterial == 5);
  if (sheet || uMaterial == 1) {
    float q = sheet ? aSt.y : -2.0;
    float u = sheet ? smoothstep(uZoneBlend[0].x, uZoneBlend[0].y, q) : 1.0;
    float v = sheet ? smoothstep(uZoneBlend[1].x, uZoneBlend[1].y, q) : 1.0;
    float w = sheet ? smoothstep(uZoneBlend[3].x, uZoneBlend[3].y, q) : 1.0;
    vBlendA = mix(mix(uWeightA[0], uWeightA[1], u), mix(uWeightA[2], uWeightA[3], w), v);
    vBlendB = mix(mix(uWeightB[0], uWeightB[1], u), mix(uWeightB[2], uWeightB[3], w), v);
    float open = visibility(aPos, aNormal, q);
    float transport = sheet ? (uVisParams.w + (1.0 - uVisParams.w) * open) * incident(aNormal) : open;
    vResidual = transport - dot(aRefA, vBlendA) - dot(aRefB, vBlendB);
  } else {
    vResidual = 0.0;
    vBlendA = vec3(0.0);
    vBlendB = vec3(0.0);
  }

  vec4 a = uLens * vec4(aPos, 1.0);
  gl_Position = vec4(uPhoto.xy * a.w + a.xy * uPhoto.zw, a.z, a.w);
}
`;

export const FOLDED_STRIP_FS = `#version 300 es
precision highp float;
precision highp int;

${AGX_GLSL}

uniform mat4 uLens;
uniform mat4 uRoomLens;
uniform sampler2D uStudio;
uniform sampler2D uRoom;
uniform sampler2D uUnshadowed;
uniform sampler2D uReceivers;
uniform sampler2D uIrradiance;
uniform sampler2D uEdges;
uniform sampler2D uInkFront;
uniform sampler2D uInkBack;

uniform vec4 uCleanRect;
uniform vec4 uActiveRect;
uniform vec4 uStockBounds;
uniform vec4 uFrontIrradRect;
uniform vec4 uBackIrradRect;
uniform vec4 uReceiverTile;   // tileW, tileH, gutterPx, 0
uniform vec4 uEdgeTile;       // tileW, tileH, gutterPx, strataCount
uniform vec2 uEdgeNyquist;    // nyquistStart, nyquistEnd
uniform vec4 uFrontSlotAtlas; // tileW, tileH, gutterPx, cols
uniform vec4 uBackSlotAtlas;  // tileW, tileH, gutterPx, cols
uniform vec4 uResSheet;       // expGain, expMin, expMax, addGain
uniform vec4 uResReceiver;    // expGain, expMin, expMax, addGain
uniform vec2 uResBounds;      // x: minShade, y: maxOverFree
uniform float uLastQ;
uniform float uIrradianceScale;
uniform float uSheetWidth;
uniform float uDisplayRatio;
uniform float uRoomBlend;
uniform float uVibrancy;
uniform float uBackFlipU;
uniform vec3 uCameraPos;
uniform vec3 uFrontTintGain;
uniform vec3 uBackTintGain;
uniform vec3 uRimAlbedo;
uniform vec4 uPaperSpec;      // base, shadeScale, fresnelStrength, fresnelPower
uniform vec3 uProxyDirs[PROXY_LIGHT_COUNT];
uniform float uProxyWeights[PROXY_LIGHT_COUNT];
uniform int uMaterial;

in vec3 vOriginal;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vSt;
in float vResidual;
in vec3 vBlendA;
in vec3 vBlendB;

out vec4 fragColor;

vec3 samplePagedArtwork(sampler2D atlasTex, vec4 atlasInfo, float rowsCount, bool flipU) {
  float pIdx = clamp(floor(vSt.y), 0.0, float(FOLD_COUNT - 1));
  float localU = flipU ? (1.0 - clamp(vSt.x, 0.0, 1.0)) : clamp(vSt.x, 0.0, 1.0);
  float localV = clamp(vSt.y - pIdx, 0.0, 1.0);

  float tileW = atlasInfo.x;
  float tileH = atlasInfo.y;
  float gutter = atlasInfo.z;
  float cols = atlasInfo.w;
  float cellW = tileW + 2.0 * gutter;
  float cellH = tileH + 2.0 * gutter;
  vec2 totalSize = vec2(cols * cellW, rowsCount * cellH);

  float col = mod(pIdx, cols);
  float row = floor(pIdx / cols);
  vec2 origin = vec2(col * cellW + gutter, row * cellH + gutter);
  vec2 uv = (origin + vec2(localU * tileW, localV * tileH)) / totalSize;

  // Continuous panel-space derivatives avoid 1px seam spikes across integer fold creases.
  vec2 raw = vec2((flipU ? -vSt.x : vSt.x) * tileW, vSt.y * tileH);
  vec2 gx = dFdx(raw) / totalSize;
  vec2 gy = dFdy(raw) / totalSize;
  return textureGrad(atlasTex, uv, gx, gy).rgb;
}

float rimIncident(vec3 n) {
  float sum = 0.42;
  for (int i = 0; i < PROXY_LIGHT_COUNT; i++) {
    sum += uProxyWeights[i] * max(0.0, dot(n, normalize(uProxyDirs[i])));
  }
  return sum;
}

void main() {
  vec4 src = uLens * vec4(vOriginal, 1.0);
  vec2 uv = src.xy / src.w * vec2(0.5, -0.5) + 0.5;

  if (uMaterial == 2 || uMaterial == 5) {
    bool isFront = (uMaterial == 2);
    vec3 base = isFront
      ? samplePagedArtwork(uInkFront, uFrontSlotAtlas, float(FRONT_GRID_ROWS), false) * uFrontTintGain
      : samplePagedArtwork(uInkBack, uBackSlotAtlas, float(BACK_GRID_ROWS), uBackFlipU > 0.5) * uBackTintGain;

    vec4 rect = isFront ? uFrontIrradRect : uBackIrradRect;
    vec2 localLight = vec2(
      mix(rect.x, rect.z, clamp(vSt.x, 0.0, 1.0)),
      mix(rect.y, rect.w, clamp(vSt.y / uLastQ, 0.0, 1.0))
    );
    vec2 cellStep = vec2(1.0 / float(ATLAS_COLS), 1.0 / float(ATLAS_ROWS));
    vec2 baseUV = localLight * cellStep;

    vec3 irrad = vec3(0.0);
    for (int j = 0; j < 3; j++) {
      vec2 uTop = baseUV + vec2(float(j) * cellStep.x, 0.0);
      vec2 uBot = uTop + vec2(0.0, cellStep.y);
      vec3 a = texture(uIrradiance, uTop).rgb;
      vec3 b = texture(uIrradiance, uBot).rgb;
      irrad += vBlendA[j] * (a * a) + vBlendB[j] * (b * b);
    }

    vec3 shade = max(
      vec3(uResBounds.x),
      uIrradianceScale * irrad * exp(clamp(uResSheet.x * vResidual, uResSheet.y, uResSheet.z)) + uResSheet.w * vResidual
    );

    // Subtle uncoated archival fiber grain attenuated by pixel footprint (zero shimmer)
    float grainFade = 1.0 - smoothstep(0.0012, 0.0085, length(fwidth(vSt)));
    float grain = 1.0 + paperMicroGrain(vSt) * 0.018 * grainFade;

    // Gentle view-dependent velvety paper sheen
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(uCameraPos - vWorldPos);
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, uPaperSpec.w) * uPaperSpec.z;
    vec3 subtlePaperSpec = vec3(uPaperSpec.x + uPaperSpec.y * clamp(shade.g, 0.0, 1.5)) + fresnel * shade * 0.35;

    vec3 reflected = (base * grain) * shade + subtlePaperSpec;
    fragColor = vec4(agxTonemap(applyVibrancy(reflected, uVibrancy)), 1.0);
    return;
  }

  if (uMaterial == 4) {
    vec3 N = normalize(vWorldNormal);
    vec3 lit = uRimAlbedo * (rimIncident(N) * 0.72);
    fragColor = vec4(agxTonemap(lit), 1.0);
    return;
  }

  vec3 surface = texture(uStudio, clamp(uv, 0.0, 1.0)).rgb;

  if (uMaterial == 3) {
    vec4 wide = uRoomLens * vec4(vOriginal, 1.0);
    vec2 roomUV = wide.xy / wide.w * vec2(0.5, -0.5) + 0.5;
    float edge = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
    float relens = max(uRoomBlend, 1.0 - smoothstep(0.0, 0.03, edge));
    surface = mix(surface, texture(uRoom, clamp(roomUV, 0.0, 1.0)).rgb, relens);
  }

  if (uMaterial == 1) {
    vec2 cleanUV = clamp((uv - uCleanRect.xy) / uCleanRect.zw, 0.0, 1.0);
    vec3 freeLit = texture(uUnshadowed, cleanUV).rgb;
    if (vSt.x > 0.5) {
      vec2 tileSz = uReceiverTile.xy;
      float gutter = uReceiverTile.z;
      vec2 grid = vec2(float(RECEIVER_COLS), float(RECEIVER_ROWS));
      vec2 localUV = clamp((uv - uActiveRect.xy) / uActiveRect.zw, 0.0, 1.0);
      vec2 v = (localUV * tileSz + gutter) / (tileSz + 2.0 * gutter) / grid;
      surface = vec3(0.0);
      for (int j = 0; j < 3; j++) {
        vec2 pt = v + vec2(float(j) / grid.x, 0.0);
        surface += vBlendA[j] * texture(uReceivers, pt).rgb
                 + vBlendB[j] * texture(uReceivers, pt + vec2(0.0, 1.0 / grid.y)).rgb;
      }
      surface = clamp(
        surface * exp(clamp(uResReceiver.x * vResidual, uResReceiver.y, uResReceiver.z))
          + uResReceiver.w * freeLit * vResidual,
        vec3(0.0),
        freeLit * uResBounds.y
      );
    } else {
      float rightSide = step(0.5, vSt.y);
      float along = mix(
        vOriginal.x / uSheetWidth + 0.5,
        (vOriginal.y - uStockBounds.x) / max(1e-5, uStockBounds.y - uStockBounds.x),
        rightSide
      );
      float down = (uStockBounds.w - vOriginal.z) / max(1e-5, uStockBounds.w - uStockBounds.z);
      vec2 field = clamp(vec2(along, down), 0.0, 1.0);
      vec2 raw = field * uEdgeTile.xy;
      vec2 cell = uEdgeTile.xy + 2.0 * uEdgeTile.z;
      vec2 total = 2.0 * cell;
      vec2 atlasUV = (raw + uEdgeTile.z + vec2(0.0, rightSide * cell.y)) / total;
      vec2 gx = dFdx(raw) / total;
      vec2 gy = dFdy(raw) / total;
      vec3 averaged = textureGrad(uEdges, atlasUV, gx, gy).rgb;
      vec3 detailed = textureGrad(uEdges, atlasUV + vec2(0.5, 0.0), gx, gy).rgb;
      float freq = uEdgeTile.w * length(vec2(dFdx(down), dFdy(down))) * uDisplayRatio;
      surface = mix(detailed, averaged, smoothstep(uEdgeNyquist.x, uEdgeNyquist.y, freq));
    }
  }

  fragColor = vec4(linearToSrgb(surface), 1.0);
}
`;
