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

export async function loadTerrain() {
  const img = new Image();
  img.src = '/phuket-terrain.png';
  await img.decode();

  const raster = document.createElement('canvas');
  raster.width = img.naturalWidth;
  raster.height = img.naturalHeight;
  const context = raster.getContext('2d', {willReadFrequently:true});
  context.drawImage(img, 0, 0);
  const pixels = context.getImageData(0, 0, raster.width, raster.height);

  function heightAt(u, v) {
    const x = Math.min(raster.width - 1, Math.max(0, Math.floor(u * raster.width)));
    const y = Math.min(raster.height - 1, Math.max(0, Math.floor(v * raster.height)));
    const offset = (y * raster.width + x) * 4;
    return (pixels.data[offset] * 256 + pixels.data[offset + 1]) / 10;
  }

  return {pixels, heightAt};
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
uniform sampler2D uTerrain;
uniform vec4 uView;
uniform vec2 uScale;
uniform vec2 uCenter;
out vec2 vUV;
${edgeFade}
void main() {
  vec2 world = (aUV - .5) * vec2(${mapWidth}, 1.0) - uCenter;
  vec2 bits = texture(uTerrain, aUV).rg * 255.0;
  float height = terrainCoverage(aUV) * dot(bits, vec2(256.0, 1.0)) * ${elevationScale / 10};
  vec2 turned = vec2(uView.x * world.x - uView.y * world.y,
                     uView.y * world.x + uView.x * world.y);
  gl_Position = vec4(vec2(turned.x, height * uView.z - turned.y * uView.w) * uScale,
                     -(turned.y * uView.z + height * uView.w) * .35, 1.0);
  vUV = aUV;
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTerrain;
uniform vec3 uSun;
uniform float uTime;
out vec4 outColor;
${edgeFade}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 t = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), t.x),
             mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), t.x), t.y);
}
float elevation(vec2 uv) {
  return dot(texture(uTerrain, uv).rg * 255.0, vec2(25.6, .1));
}
vec3 landColor(float tile) {
  if (tile < 15.0) return vec3(.20, .37, .22);
  if (tile < 35.0) return vec3(.37, .50, .30);
  if (tile < 45.0) return vec3(.53, .56, .34);
  if (tile < 55.0) return vec3(.59, .55, .47);
  if (tile < 65.0) return vec3(.76, .68, .51);
  if (tile > 90.0) return vec3(.28, .45, .32);
  return vec3(.42, .51, .37);
}
void main() {
  ivec2 size = textureSize(uTerrain, 0);
  ivec2 cell = clamp(ivec2(vUV * vec2(size)), ivec2(0), size - 1);
  float cover = texelFetch(uTerrain, cell, 0).b * 255.0;
  bool outside = any(lessThan(vUV, vec2(0))) || any(greaterThan(vUV, vec2(1)));
  float tile = outside ? 95.0 : cover;
  float coverage = terrainCoverage(vUV);
  float nearLand = exp(-tile * .057) * coverage;
  float shore = exp(-tile * .25) * coverage;
  float warmth = 1.0 - smoothstep(.18, .76, uSun.y);
  vec3 deep = mix(vec3(.047, .233, .295), vec3(.11, .195, .30), warmth);
  vec3 color;
  if (tile >= 128.0 && coverage > 0.0) {
    vec2 delta = 2.0 / vec2(textureSize(uTerrain, 0));
    float risingEast = elevation(vUV + vec2(delta.x,0)) - elevation(vUV - vec2(delta.x,0));
    float risingSouth = elevation(vUV + vec2(0,delta.y)) - elevation(vUV - vec2(0,delta.y));
    vec3 normal = normalize(vec3(-risingEast * .019, 1.0, -risingSouth * .019));
    float direct = clamp(dot(normal, uSun), 0.05, 1.0);
    float meters = elevation(vUV);
    for (int i = 1; i <= 4; ++i) {
      float stepSize = float(i) * .006;
      float ahead = elevation(vUV + stepSize * vec2(uSun.x / .74, uSun.z));
      direct *= 1.0 - .23 * smoothstep(0.0, 28.0, ahead - meters - stepSize * uSun.y * 8300.0);
    }
    float textureShade = (.84 + .23 * noise(vUV * 205.0) + .08 * noise(vUV * 590.0));
    vec3 base = landColor(tile - 128.0) * textureShade;
    vec3 lit = vec3(1.16, 1.12, 1.04) * (1.0 - warmth) + vec3(1.42, 1.01, .73) * warmth;
    color = mix(deep, base * (vec3(.56, .62, .71) + direct * lit * .65), coverage);
  } else {
    vec3 shallow = mix(vec3(.13, .60, .58), vec3(.34, .57, .52), warmth);
    vec2 flow = vUV * vec2(.74, 1.0);
    float ripple = sin(flow.y * 390.0 + noise(flow * 91.0) * 5.0 + uTime * 1.8
      + sin(flow.x * 180.0 - uTime * .9) * 1.4);
    float waves = ripple * .014 + (noise(flow * 170.0 + vec2(uTime*.34, 0)) - .5) * .025;
    float reflectedLight = (flow.x - .37 - uSun.x * .48 + (flow.y - .5) * .42) * 6.3;
    float reflection = exp(-reflectedLight * reflectedLight);
    float grain = pow(max(ripple, 0.0), 10.0) * (.31 + .69 * hash(floor(flow * 450.0)));
    color = mix(deep, shallow, nearLand) + waves;
    color += vec3(1.0,.55,.27) * reflection * warmth * (.075 + grain * .24);
    color += vec3(.25,.37,.29) * shore * (.17 + .15 * ripple);
  }
  float edge = 1.0 - smoothstep(.30, 1.03, length((vUV - .5) * vec2(.74,1.0))) * .44;
  outColor = vec4(color * edge, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(log || 'Terrain shader compilation failed');
  }
  return shader;
}

function terrainMesh() {
  const columns = 258;
  const rows = 344;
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
      triangles.set([v, v + 1, v + stride, v + 1, v + stride + 1, v + stride], offset);
    }
  }
  return {vertices, triangles};
}

export function makeTerrainRenderer(canvas, pixels) {
  const gl = canvas.getContext('webgl2', {antialias:false, alpha:false, powerPreference:'low-power'});
  if (!gl) throw new Error('WebGL 2 is unavailable');

  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(.05, .18, .24, 1);
  const uniforms = Object.fromEntries(['uView', 'uScale', 'uCenter', 'uSun', 'uTime']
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

  return (view, sun, time) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(uniforms.uView, view.cosYaw, view.sinYaw, view.cosPitch, view.sinPitch);
    gl.uniform2f(uniforms.uScale, 2 * view.scale / view.width, 2 * view.scale / view.height);
    gl.uniform2f(uniforms.uCenter, view.centerX, view.centerZ);
    gl.uniform3fv(uniforms.uSun, sun);
    gl.uniform1f(uniforms.uTime, time);
    gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_INT, 0);
  };
}

export function makeFlatRenderer(canvas, {pixels, heightAt}) {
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
  const output = canvas.getContext('2d');
  return view => {
    const fit = canvas.width / view.width;
    output.fillStyle = '#0e4153';
    output.fillRect(0, 0, canvas.width, canvas.height);
    const left = view.width / 2 - view.scale * (mapWidth / 2 + view.centerX);
    const top = view.height / 2 - view.scale * (.5 + view.centerZ);
    output.drawImage(map, left * fit, top * fit, view.scale * mapWidth * fit, view.scale * fit);
  };
}
