// Coordinates match the cropped Mapzen / ESA WorldCover raster.
export const bounds = {west: 98.170, south: 7.720, east: 98.555, north: 8.235};
export const mapWidth = .74;
const elevationScale = .00012;

export function project(view, u, v, elevation = 0) {
  const x = (u - .5) * mapWidth - view.centerX;
  const z = v - .5 - view.centerZ;
  const height = elevation * elevationScale;
  const rotatedX = view.cosYaw * x - view.sinYaw * z;
  const rotatedZ = view.sinYaw * x + view.cosYaw * z;

  return [
    view.width / 2 + rotatedX * view.scale,
    view.height / 2 + (rotatedZ * view.sinPitch - height * view.cosPitch) * view.scale,
  ];
}

export async function loadTerrain(images) {
  async function decode(texture, originalURL) {
    if (texture instanceof HTMLImageElement) return texture.decode().then(() => texture, () => null);
    const image = new Image();
    const blobURL = texture && URL.createObjectURL(texture);
    image.src = blobURL || originalURL;
    try {
      await image.decode();
      return image;
    } catch {
      return null;
    } finally {
      if (blobURL) URL.revokeObjectURL(blobURL);
    }
  }
  const [heightImage, detailed] = await Promise.all([
    decode(images?.elevation, '/phuket-terrain.png'),
    decode(images?.surface, '/phuket-surface.webp'),
  ]);
  if (!heightImage) {
    if (detailed) return {surface:detailed, pixels:null, heightAt:() => 0};
    throw new Error('Terrain and surface images unavailable');
  }

  const raster = document.createElement('canvas');
  raster.width = heightImage.naturalWidth;
  raster.height = heightImage.naturalHeight;
  const context = raster.getContext('2d', {willReadFrequently:true});
  context.drawImage(heightImage, 0, 0);
  const pixels = context.getImageData(0, 0, raster.width, raster.height);

  function sample(x, y) {
    const offset = (y * raster.width + x) * 4;
    return (pixels.data[offset] * 256 + pixels.data[offset + 1]) / 10;
  }
  // Match LINEAR sampling at texel centres, including clamped border pixels.
  function heightAt(u, v) {
    const x = Math.min(raster.width - 1, Math.max(0, u * raster.width - .5));
    const y = Math.min(raster.height - 1, Math.max(0, v * raster.height - .5));
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, raster.width - 1), y1 = Math.min(y0 + 1, raster.height - 1);
    const a = sample(x0,y0) * (1 - (x-x0)) + sample(x1,y0) * (x-x0);
    const b = sample(x0,y1) * (1 - (x-x0)) + sample(x1,y1) * (x-x0);
    return a + (b - a) * (y-y0);
  }

  // Use the same triangle and vertex heights as the visible surface.
  // A raw raster sample can otherwise float above a ridge when zoomed in.
  function meshHeight(u, v, window) {
    const [left, top, width, height] = window;
    const gx = (u - left) * columns / width, gy = (v - top) * rows / height;
    if (gx < 0 || gx >= columns || gy < 0 || gy >= rows) return heightAt(u, v);
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const x = gx - ix, y = gy - iy;
    function vertex(a, b) {
      const s = left + (ix + a) * width / columns;
      const t = top + (iy + b) * height / rows;
      const edge = Math.min(1, Math.max(0, Math.min(s, t, 1-s, 1-t) / .067));
      return heightAt(s, t) * edge * edge * (3 - 2 * edge);
    }
    const east = vertex(1, 0), south = vertex(0, 1);
    return x + y <= 1
      ? (1-x-y) * vertex(0, 0) + x * east + y * south
      : (x+y-1) * vertex(1, 1) + (1-y) * east + (1-x) * south;
  }
  function pinHeights(view) {
    const window = terrainWindow(view, pixels);
    return (u, v) => meshHeight(u, v, window);
  }

  return {pixels, heightAt, pinHeights, surface: detailed ?? reliefMap(pixels, heightAt)};
}

const edgeFade = `
float terrainCoverage(vec2 uv) {
  vec2 distanceToEdge = min(uv, 1.0 - uv);
  return smoothstep(0.0, .067, min(distanceToEdge.x, distanceToEdge.y));
}
`;

const vertexSource = `#version 300 es
precision highp float;
in vec2 aUV;
uniform highp sampler2D uTerrain;
uniform vec4 uView;
uniform vec2 uScale;
uniform vec2 uCenter;
uniform vec4 uWindow;
out vec2 vUV;
${edgeFade}
void main() {
  vec2 uv = uWindow.xy + uWindow.zw * aUV;
  vec2 world = (uv - .5) * vec2(${mapWidth}, 1.0) - uCenter;
  vec2 bits = texture(uTerrain, uv).rg * 255.0;
  float height = terrainCoverage(uv) * dot(bits, vec2(256.0, 1.0)) * ${elevationScale / 10};
  vec2 turned = vec2(uView.x * world.x - uView.y * world.y,
                     uView.y * world.x + uView.x * world.y);
  gl_Position = vec4(vec2(turned.x, height * uView.z - turned.y * uView.w) * uScale,
                     -(turned.y * uView.z + height * uView.w) * .35, 1.0);
  vUV = uv;
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec2 vUV;
uniform highp sampler2D uTerrain;
uniform sampler2D uSurface;
uniform sampler2D uNoise;
uniform vec3 uSun;
uniform float uTime;
uniform vec2 uPixel;
uniform vec4 uView;
out vec4 outColor;

float elevation(vec2 uv) {
  return dot(textureLod(uTerrain, uv, 0.0).rg * 255.0, vec2(25.6, .1));
}

// Compute the noise gradients before branching at the coast. GPUs can
// otherwise select the wrong mip level at the edge of a beach.
vec2 gradX, gradY;
vec2 field(vec2 position, vec2 scale) {
  return textureGrad(uNoise, position, gradX * scale, gradY * scale).rg;
}

vec3 hills(vec3 base, float dusk, vec2 p, float fine) {
  vec2 stepUV = 1.15 / vec2(textureSize(uTerrain, 0));
  vec2 dx = vec2(stepUV.x, 0.);
  vec2 dz = vec2(0., stepUV.y);
  float eastHeight = elevation(vUV + dx), westHeight = elevation(vUV - dx);
  float southHeight = elevation(vUV + dz), northHeight = elevation(vUV - dz);
  float east = eastHeight - westHeight;
  float south = southHeight - northHeight;
  vec3 normal = normalize(vec3(-east * .034, 1., -south * .034));
  float direct = max(0., dot(normal, uSun));
  float meters = elevation(vUV);
  // Soft ridge shadows, in world coordinates so light follows the sun as the camera rotates.
  float shade = 0.;
  for (int i = 1; i <= 5; ++i) {
    float d = float(i * i) * .0017;
    float horizon = elevation(vUV + d * vec2(uSun.x / .74, uSun.z));
    shade = max(shade, smoothstep(0., 32. + d * 2700., horizon - meters - d * uSun.y * 8300.));
  }
  vec3 ambient = mix(vec3(.54, .65, .74), vec3(.62, .55, .68), dusk);
  vec3 light = mix(vec3(.72, .68, .55), vec3(1.63, .90, .40), dusk);
  vec3 color = base * (ambient + direct * (1. - .83 * shade) * light);
  float canopy = field(p * 18.7, vec2(18.7)).g;
  color *= 1. + (canopy - .5) * .26 + (fine - .5) * .23;
  color += vec3(.12,.19,.23) * (1. - direct) * (.22 + .45 * dusk);
  // Shade the hollows using the same elevation samples as the ridge normals.
  float curvature = 4. * meters - (westHeight + eastHeight + northHeight + southHeight);
  color *= 1. + .105 * clamp(curvature / 32., -1., 1.);
  // The overhead view reveals 50 m index contours where pixels can resolve them.
  if (uView.z < .01) {
    vec2 slopeMeters = vec2(east, south) / (2. * stepUV * vec2(.74, 1.));
    float span = max(.25, length(vec2(dot(slopeMeters, gradX), dot(slopeMeters, gradY))));
    float band = abs(fract(meters / 50. + .5) - .5) * 50.;
    float contour = (1. - smoothstep(.18, 1.1, band / span)) * (1. - smoothstep(8., 20., span));
    color = mix(color, vec3(.98,.93,.70), .44 * contour * smoothstep(18., 42., meters));
  }
  vec3 highlight = max(vec3(0.), color - .74);
  return color - highlight * .55;
}

vec3 ocean(vec3 base, float dusk, vec2 p, float fine) {
  // Crossed swells distort finer, wind-driven ripples. Mip filtering fades
  // the small crests naturally as the camera pulls away.
  vec2 swell = field(p * .28 + uTime * vec2(.0006, -.001), vec2(.28)) - .5;
  // World-space crests travel at different speeds. Fade subpixel waves at island scale.
  vec2 swellDirection = vec2(.88, .47);
  float phase = dot(p, swellDirection) * 365. - uTime * 1.3 + 2.8 * swell.y;
  float crossing = dot(p, vec2(-.49, .87)) * 620. - uTime * 1.68 + 1.9 * swell.x;
  float footprint = max(length(gradX), length(gradY));
  float primary = sin(phase) * (1. - smoothstep(1., 3., footprint * 365.));
  float secondary = sin(crossing) * (1. - smoothstep(1., 3., footprint * 620.));
  float slope = .58 * primary + .27 * secondary;
  vec2 wind = p * vec2(1.6, 5.9) + swell * .019 + swellDirection * slope * .006;
  vec2 wave = field(wind + vec2(.002, .008) * uTime, vec2(1.6, 5.9)) - .5;
  vec2 chop = field(vec2(p.x * 5.3 - p.y * 2.1, p.y * 18.) +
    wave * .014 - vec2(.004, .012) * uTime, vec2(5.7, 18.)) - .5;
  float facets = dot(wave, vec2(.54,.46)) + .52 * chop.x + .20 * (fine - .5) + .18 * slope;
  vec2 rotated = vec2(dot(p, vec2(uView.x, -uView.y)), dot(p, uView.yx));
  float across = dot(uSun.xz, vec2(uView.x, -uView.y));
  float offset = rotated.x - across * .44 + .22 * rotated.y + .045 * swell.x;
  float reflection = exp(-offset * offset * 34.);
  float path = exp(-offset * offset * 165.);
  float sparkle = smoothstep(.095, .39, facets + .095 * swell.y);
  float light = .94 + .085 * swell.x + .16 * facets + .04 * chop.y;
  vec3 blue = mix(base, base * vec3(.94, .66, .78) + vec3(.066,.015,.045), dusk);
  vec3 water = blue * light + vec3(.12, .33, .37) * max(0., facets) * .32;
  float shallow = smoothstep(.28, .62, base.g);
  float crest = smoothstep(.50, .78, slope) * (.36 + .64 * smoothstep(-.25, .30, chop.x));
  water = mix(water, vec3(.69, .89, .87), shallow * crest * .36);
  // Use the shallow-water colour ramp as a shoreline distance proxy.
  // Break up the advancing foam with the same wind field as the open water.
  float shoal = smoothstep(.42, .79, base.g);
  float breaker = sin(shoal * 16. - uTime * 1.65 + 2.4 * swell.x + wave.y);
  float foam = smoothstep(.57, .99, breaker) * (.52 + .43 * chop.y);
  foam *= shoal * (1. - smoothstep(.00045, .00165, footprint));
  water = mix(water, vec3(.88,.98,.94), foam * (.72 - .22 * dusk));
  water += vec3(.63,.89,1.) * sparkle * (.11 + .24 * (1. - dusk) * reflection);
  water += dusk * vec3(1.,.55,.25) *
    (.24 * reflection + .22 * path + (.46 * reflection + .88 * path) * sparkle + reflection * facets * .57);
  return water;
}

void main() {
  vec2 p = (vUV - .5) * vec2(.74, 1.);
  gradX = dFdx(p);
  gradY = dFdy(p);
  vec3 base = texture(uSurface, vUV).rgb;
  // Water is cyan in the surface palette. Blend the lighting models along the shore.
  float water = smoothstep(.018, .20, base.b - base.r);
  float dusk = 1. - smoothstep(.29, .78, uSun.y);
  float fine = texture(uNoise, p * 43.).r;
  vec3 color;
  if (water > .995) color = ocean(base, dusk, p, fine);
  else if (water < .005) color = hills(base, dusk, p, fine);
  else color = mix(hills(base, dusk, p, fine), ocean(base, dusk, p, fine), water);
  vec2 screen = gl_FragCoord.xy * uPixel - .5;
  color *= 1.05 - .63 * dot(screen, screen);
  color += vec3(1., .57, .33) * dusk * .065 * smoothstep(.16, .5, screen.y);
  outColor = vec4(color, 1.);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

const columns = 256;
const rows = 344;

function terrainWindow(view, pixels) {
  // At close range spend the same triangle budget on the visible terrain.
  // Snap the smaller grid to elevation texels to avoid shimmer while panning.
  const halfW = view.width / (2 * view.scale);
  const halfH = view.height / (2 * view.scale * view.sinPitch) + .08 * view.cosPitch / view.sinPitch;
  const extentX = (Math.abs(view.cosYaw) * halfW + Math.abs(view.sinYaw) * halfH) / mapWidth;
  const extentZ = Math.abs(view.sinYaw) * halfW + Math.abs(view.cosYaw) * halfH;
  const focusX = .5 + view.centerX / mapWidth;
  const focusZ = .5 + view.centerZ;
  const cropX = extentX < .245;
  const cropZ = extentZ < .245;
  return [
    cropX ? Math.round((focusX - .25) * pixels.width) / pixels.width : 0,
    cropZ ? Math.round((focusZ - .25) * pixels.height) / pixels.height : 0,
    cropX ? .5 : 1, cropZ ? .5 : 1];
}

function terrainMesh() {
  const vertices = new Float32Array((columns + 3) * (rows + 3) * 2);
  const triangles = new Uint32Array((columns + 2) * (rows + 2) * 6);
  const coordinate = (i, count) => i === 0 ? -3 :
    i === count + 2 ? 4 : (i - 1) / count;
  const stride = columns + 3;

  for (let y = 0; y < rows + 3; y++) {
    for (let x = 0; x < stride; x++) {
      const offset = (y * stride + x) * 2;
      vertices[offset] = coordinate(x, columns);
      vertices[offset + 1] = coordinate(y, rows);
    }
  }
  for (let y = 0; y < rows + 2; y++) {
    for (let x = 0; x < columns + 2; x++) {
      const v = y * stride + x;
      const offset = (y * (columns + 2) + x) * 6;
      triangles[offset] = v;
      triangles[offset + 1] = v + 1;
      triangles[offset + 2] = v + stride;
      triangles[offset + 3] = v + 1;
      triangles[offset + 4] = v + stride + 1;
      triangles[offset + 5] = v + stride;
    }
  }
  return {vertices, triangles};
}

export function prepareTerrainRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {antialias:false, alpha:false, powerPreference:'low-power'});
  if (!gl) throw new Error('WebGL 2 is unavailable');

  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  return ({pixels, surface}) => {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!pixels) throw new Error('Elevation image unavailable');
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(.05, .18, .24, 1);
    const uniforms = Object.fromEntries(['uView', 'uScale', 'uCenter', 'uSun', 'uTime', 'uWindow', 'uPixel', 'uSurface', 'uNoise']
      .map(name => [name, gl.getUniformLocation(program, name)]));

    const {vertices, triangles} = terrainMesh();
    const coordinates = gl.getAttribLocation(program, 'aUV');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(coordinates);
    gl.vertexAttribPointer(coordinates, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    // Keep the atlas within the texture limit on low-memory WebGL devices.
    const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (surface.height > limit) {
      const smaller = document.createElement('canvas');
      smaller.width = Math.round(surface.width * limit / surface.height);
      smaller.height = limit;
      smaller.getContext('2d').drawImage(surface, 0, 0, smaller.width, smaller.height);
      surface = smaller;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, surface);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Preserve fine land cover at oblique angles on supported devices.
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) {
      const max = gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
      gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(2, max));
    }
    gl.uniform1i(uniforms.uSurface, 1);

    const noise = new Uint8Array(256 * 256 * 2);
    let seed = 742;
    for (let i = 0; i < noise.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noise[i] = seed >>> 24;
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, noise);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniforms.uNoise, 2);

    return (view, sun, time) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(uniforms.uView, view.cosYaw, view.sinYaw, view.cosPitch, view.sinPitch);
      gl.uniform2f(uniforms.uScale, 2 * view.scale / view.width, 2 * view.scale / view.height);
      gl.uniform2f(uniforms.uCenter, view.centerX, view.centerZ);
      gl.uniform4f(uniforms.uWindow, ...terrainWindow(view, pixels));
      gl.uniform2f(uniforms.uPixel, 1 / canvas.width, 1 / canvas.height);
      gl.uniform3fv(uniforms.uSun, sun);
      gl.uniform1f(uniforms.uTime, time);
      gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_INT, 0);
    };
  };
}

function reliefMap(pixels, heightAt) {
  const map = document.createElement('canvas');
  map.width = pixels.width;
  map.height = pixels.height;
  const context = map.getContext('2d');
  const relief = context.createImageData(map.width, map.height);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const offset = (y * map.width + x) * 4;
      const land = pixels.data[offset + 2] >= 128;
      const slope = heightAt((x + 2) / map.width, (y + 2) / map.height) - heightAt(x / map.width, y / map.height);
      const shade = Math.min(45, Math.max(-32, slope * .6));
      const coast = 53 * Math.exp(-pixels.data[offset + 2] / 21);
      relief.data.set(land ? [69 + shade, 111 + shade, 73 + shade, 255] : [14, 65 + coast, 83 + coast, 255], offset);
    }
  }
  context.putImageData(relief, 0, 0);
  return map;
}

export function makeFlatRenderer(canvas, {surface}) {
  const output = canvas.getContext('2d');
  return view => {
    const fit = canvas.width / view.width;
    output.fillStyle = '#073d5d';
    output.fillRect(0, 0, canvas.width, canvas.height);
    const left = view.width / 2 - view.scale * (mapWidth / 2 + view.centerX);
    const top = view.height / 2 - view.scale * (.5 + view.centerZ);
    output.drawImage(surface, left * fit, top * fit, view.scale * mapWidth * fit, view.scale * fit);
  };
}
