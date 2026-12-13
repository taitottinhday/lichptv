// Làm đẹp và biến hình bằng WebGL: mịn da giữ nét, trắng hồng theo vùng da, phóng to / bóp nắn khuôn mặt.
// Một lượt vẽ duy nhất cho mỗi khung hình nên chạy được trên điện thoại.
export const MAX_WARPS = 12;

const VERTEX = `
attribute vec2 aUv;
varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4(aUv.x * 2.0 - 1.0, 1.0 - aUv.y * 2.0, 0.0, 1.0); }`;

const FRAGMENT = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uImage;
uniform sampler2D uMask;
uniform vec2 uSize;
uniform float uSmooth;
uniform float uWhiten;
uniform float uRosy;
uniform float uRadius;
uniform int uCount;
uniform vec4 uWarp[${MAX_WARPS}];
uniform vec2 uPush[${MAX_WARPS}];

void main() {
  vec2 p = vUv * uSize;
  vec2 q = p;
  for (int i = 0; i < ${MAX_WARPS}; i++) {
    if (i >= uCount) break;
    vec4 warp = uWarp[i];
    vec2 d = p - warp.xy;
    float k = length(d) / warp.z;
    if (k < 1.0) {
      float fall = (1.0 - k * k) * (1.0 - k * k);
      q += d * (-warp.w * fall) - uPush[i] * fall;
    }
  }
  vec3 color = texture2D(uImage, q / uSize).rgb;
  float skin = texture2D(uMask, q / uSize).a;

  if (uSmooth > 0.0 && skin > 0.01) {
    vec3 sum = color;
    float total = 1.0;
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 2.39996;
      float reach = sqrt((float(i) + 0.5) / 16.0) * uRadius;
      vec3 near = texture2D(uImage, (q + vec2(cos(angle), sin(angle)) * reach) / uSize).rgb;
      vec3 diff = near - color;
      float weight = exp(-dot(diff, diff) * 45.0); // chỉ hòa các điểm cùng tông: giữ nét mắt, mũi
      sum += near * weight;
      total += weight;
    }
    color = mix(color, sum / total, uSmooth * skin);
  }

  if (uWhiten > 0.0) {
    float amount = uWhiten * (0.3 + 0.7 * skin);
    float beta = 1.0 + amount * 3.2;
    color = log(color * (beta - 1.0) + 1.0) / log(beta);
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(color, vec3(luma) * vec3(1.05, 1.0, 1.02), 0.22 * amount * skin); // bớt vàng
  }
  color += vec3(0.075, -0.004, 0.032) * uRosy * skin;
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

function setup(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const uv = gl.getAttribLocation(program, 'aUv');
  gl.enableVertexAttribArray(uv);
  gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
  const textures = [0, 1].map((unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
      .forEach(([name, value]) => gl.texParameteri(gl.TEXTURE_2D, name, value));
    return texture;
  });
  const uniform = (name) => gl.getUniformLocation(program, name);
  gl.uniform1i(uniform('uImage'), 0);
  gl.uniform1i(uniform('uMask'), 1);
  const locations = Object.fromEntries(['uSize', 'uSmooth', 'uWhiten', 'uRosy', 'uRadius', 'uCount', 'uWarp', 'uPush'].map((name) => [name, uniform(name)]));
  return { gl, textures, locations };
}

export function createBeautyPass() {
  let canvas = null;
  let context = null;
  let failed = false;
  const warpData = new Float32Array(MAX_WARPS * 4);
  const pushData = new Float32Array(MAX_WARPS * 2);

  return {
    /** Trả về canvas đã xử lý, hoặc null nếu máy không chạy được WebGL (bên gọi tự lo phương án dự phòng). */
    apply(source, { mask, smooth = 0, whiten = 0, rosy = 0, radius = 6, warps = [] }) {
      if (failed || typeof document === 'undefined') return null;
      try {
        if (!context || context.gl.isContextLost()) {
          canvas = document.createElement('canvas');
          context = setup(canvas);
          if (!context) { failed = true; return null; }
        }
        const { gl, textures, locations } = context;
        const { width, height } = source;
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        gl.viewport(0, 0, width, height);
        [source, mask].forEach((image, unit) => {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        });
        const count = Math.min(MAX_WARPS, warps.length);
        warpData.fill(0);
        pushData.fill(0);
        warps.slice(0, count).forEach((warp, index) => {
          warpData.set([warp.x, warp.y, Math.max(1, warp.radius), warp.strength || 0], index * 4);
          pushData.set([warp.pushX || 0, warp.pushY || 0], index * 2);
        });
        gl.uniform2f(locations.uSize, width, height);
        gl.uniform1f(locations.uSmooth, smooth);
        gl.uniform1f(locations.uWhiten, whiten);
        gl.uniform1f(locations.uRosy, rosy);
        gl.uniform1f(locations.uRadius, radius);
        gl.uniform1i(locations.uCount, count);
        gl.uniform4fv(locations.uWarp, warpData);
        gl.uniform2fv(locations.uPush, pushData);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return canvas;
      } catch (error) {
        console.warn('Không chạy được hiệu ứng làm đẹp:', error.message);
        failed = true;
        return null;
      }
    }
  };
}
