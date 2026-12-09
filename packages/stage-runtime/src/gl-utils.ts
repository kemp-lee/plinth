export interface TextureOptions {
  srgb: boolean;
  mipmap: boolean;
  maxAniso?: number;
}

export interface GlResourceBag {
  programs: WebGLProgram[];
  vaos: WebGLVertexArrayObject[];
  buffers: WebGLBuffer[];
  textures: WebGLTexture[];
}

export function createResourceBag(): GlResourceBag {
  return { programs: [], vaos: [], buffers: [], textures: [] };
}

export function destroyGlResources(gl: WebGL2RenderingContext, bag: GlResourceBag): void {
  for (const t of bag.textures) gl.deleteTexture(t);
  for (const b of bag.buffers) gl.deleteBuffer(b);
  for (const v of bag.vaos) gl.deleteVertexArray(v);
  for (const p of bag.programs) gl.deleteProgram(p);
  bag.textures.length = 0;
  bag.buffers.length = 0;
  bag.vaos.length = 0;
  bag.programs.length = 0;
}

function injectDefines(source: string, defines?: Record<string, number | string>): string {
  if (!defines || Object.keys(defines).length === 0) return source;
  const header = Object.entries(defines)
    .map(([k, v]) => `#define ${k} ${v}`)
    .join("\n");
  const versionMatch = source.match(/^#version\s+300\s+es\s*\r?\n/);
  if (versionMatch) {
    return `${versionMatch[0]}${header}\n${source.slice(versionMatch[0].length)}`;
  }
  return `#version 300 es\n${header}\n${source}`;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create WebGL2 shader.");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "Unknown shader compile error";
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed:\n${log}`);
  }
  return shader;
}

export function compileProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  defines?: Record<string, number | string>,
  bag?: GlResourceBag,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, injectDefines(vertexSource, defines));
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, injectDefines(fragmentSource, defines));
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("Failed to create WebGL2 program.");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "Unknown program link error";
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed:\n${log}`);
  }
  bag?.programs.push(program);
  return program;
}

export function getMaxAnisotropy(gl: WebGL2RenderingContext): {
  ext: EXT_texture_filter_anisotropic | null;
  max: number;
} {
  const ext = gl.getExtension("EXT_texture_filter_anisotropic");
  if (!ext) return { ext: null, max: 1 };
  const max = Math.min(16, Number(gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1);
  return { ext, max };
}

export function createTexture2D(
  gl: WebGL2RenderingContext,
  source: TexImageSource,
  opts: TextureOptions,
  aniso?: { ext: EXT_texture_filter_anisotropic | null; max: number },
  bag?: GlResourceBag,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("Failed to create WebGL2 texture.");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  const internalFormat = opts.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (opts.mipmap) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso?.ext && aniso.max > 1) {
      const level = Math.min(opts.maxAniso ?? aniso.max, aniso.max);
      gl.texParameterf(gl.TEXTURE_2D, aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, level);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  bag?.textures.push(tex);
  return tex;
}

export function updateTexture2D(
  gl: WebGL2RenderingContext,
  tex: WebGLTexture,
  source: TexImageSource,
  opts: TextureOptions,
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  const internalFormat = opts.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, source);
  if (opts.mipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }
}

export function createVertexBuffer(
  gl: WebGL2RenderingContext,
  vao: WebGLVertexArrayObject,
  location: number,
  data: Float32Array,
  components: number,
  dynamic = false,
  bag?: GlResourceBag,
): WebGLBuffer {
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  if (!buf) throw new Error("Failed to create WebGL2 array buffer.");
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, components, gl.FLOAT, false, 0, 0);
  bag?.buffers.push(buf);
  return buf;
}

export function createIndexBuffer(
  gl: WebGL2RenderingContext,
  vao: WebGLVertexArrayObject,
  indices: Uint32Array,
  bag?: GlResourceBag,
): WebGLBuffer {
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  if (!buf) throw new Error("Failed to create WebGL2 index buffer.");
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  bag?.buffers.push(buf);
  return buf;
}

export async function fetchJsonWithSize<T>(url: string): Promise<{ data: T; bytes: number }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  const buf = await res.arrayBuffer();
  const text = new TextDecoder("utf-8").decode(buf);
  return { data: JSON.parse(text) as T, bytes: buf.byteLength };
}

export async function decodeImageBlob(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = "async";
  img.src = objectUrl;
  try {
    await img.decode();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  return img;
}

export async function fetchImageWithSize(
  url: string,
): Promise<{ image: HTMLImageElement; bytes: number }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch image ${url}: ${res.status} ${res.statusText}`);
  }
  const buf = await res.arrayBuffer();
  const mime = res.headers.get("content-type") || "image/webp";
  const blob = new Blob([buf], { type: mime });
  const image = await decodeImageBlob(blob);
  return { image, bytes: buf.byteLength };
}
