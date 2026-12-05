/* ==========================================================================
   CRT renderer (WebGL)
   Shader written after Timothy Lottes' public-domain "CRT-styled scan-line
   shader": gaussian beam profile across each scanline, gaussian horizontal
   filtering, aperture-grille phosphor mask and bloom, plus a beam whose
   width grows with brightness (bright lines bloom into the dark gap between
   lines, as on a real tube), optional screen curvature, rounded corners and
   vignette. Works in linear light (gamma 2) for correct blending.
   An optional first pass keeps a phosphor afterglow: each new frame is
   combined with the decayed previous one at source resolution (340 x 250),
   so sprites the games flicker between frames read as steady, as they do
   on a TV.
   ========================================================================== */
class CrtRenderer {
  constructor(canvas) {
    const opts = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl; this.canvas = canvas; this.curve = 1; this.lost = false; this.glow = 0;
    const vs = 'attribute vec2 aPos; varying vec2 vUV; void main(){ vUV = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
    const fs = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uSrc;      // texture size (340 x 250 emulator frame)
uniform vec4 uCrop;     // visible part of the frame: x, y, width, height in texels
uniform float uCurve;   // 0 = flat monitor, 1 = curved TV glass
uniform float uMask;    // phosphor mask strength
uniform float uScanK;   // scanline sharpness (lowered when the picture is small, to avoid moire)
uniform float uBoost;   // brightness compensation for mask and scanline gaps
varying vec2 vUV;

vec3 lin(vec3 c) { return c * c; }
vec3 fetch(vec2 pos, vec2 off) {
  vec2 p = floor(pos * uCrop.zw + off) + 0.5;
  if (p.x < 0.0 || p.y < 0.0 || p.x > uCrop.z || p.y > uCrop.w) return vec3(0.0);
  return lin(texture2D(uTex, (p + uCrop.xy) / uSrc).rgb);
}
vec2 dist(vec2 pos) { pos *= uCrop.zw; return -((pos - floor(pos)) - 0.5); }
float gaus(float x, float scale) { return exp2(scale * x * x); }
vec3 horz3(vec2 pos, float off, float s) {
  vec3 b = fetch(pos, vec2(-1.0, off)), c = fetch(pos, vec2(0.0, off)), d = fetch(pos, vec2(1.0, off));
  float dx = dist(pos).x, wb = gaus(dx - 1.0, s), wc = gaus(dx, s), wd = gaus(dx + 1.0, s);
  return (b * wb + c * wc + d * wd) / (wb + wc + wd);
}
vec3 horz5(vec2 pos, float off, float s) {
  vec3 a = fetch(pos, vec2(-2.0, off)), b = fetch(pos, vec2(-1.0, off)), c = fetch(pos, vec2(0.0, off)),
       d = fetch(pos, vec2(1.0, off)), e = fetch(pos, vec2(2.0, off));
  float dx = dist(pos).x;
  float wa = gaus(dx - 2.0, s), wb = gaus(dx - 1.0, s), wc = gaus(dx, s), wd = gaus(dx + 1.0, s), we = gaus(dx + 2.0, s);
  return (a * wa + b * wb + c * wc + d * wd + e * we) / (wa + wb + wc + wd + we);
}
// beam profile across a scanline; brighter channels get a wider beam
vec3 beam(vec3 c, float dy) {
  vec3 scale = mix(vec3(-12.0), vec3(-4.5), sqrt(clamp(c, 0.0, 1.0))) * uScanK;
  return c * exp2(scale * dy * dy);
}
vec3 tri(vec2 pos) {
  float dy = dist(pos).y;
  return beam(horz3(pos, -1.0, -3.0), dy - 1.0) + beam(horz5(pos, 0.0, -3.0), dy) + beam(horz3(pos, 1.0, -3.0), dy + 1.0);
}
vec3 bloom(vec2 pos) {
  float dy = dist(pos).y;
  vec3 a = horz5(pos, -1.0, -1.5), b = horz5(pos, 0.0, -1.5), c = horz5(pos, 1.0, -1.5);
  return a * gaus(dy - 1.0, -2.0) + b * gaus(dy, -2.0) + c * gaus(dy + 1.0, -2.0);
}
vec2 warp(vec2 pos) {
  pos = pos * 2.0 - 1.0;
  pos *= vec2(1.0 + pos.y * pos.y * 0.031 * uCurve, 1.0 + pos.x * pos.x * 0.041 * uCurve);
  return pos * 0.5 + 0.5;
}
vec3 mask(vec2 frag) {            // aperture grille: vertical red, green, blue stripes, 3 device pixels per triad
  float x = fract(frag.x / 3.0);
  vec3 m = vec3(0.55);
  if (x < 0.3333) m.r = 1.45; else if (x < 0.6667) m.g = 1.45; else m.b = 1.45;
  return mix(vec3(1.0), m, uMask);
}
void main() {
  vec2 pos = warp(vUV);
  vec3 col = tri(pos) + bloom(pos) * 0.12;
  col *= mask(gl_FragCoord.xy) * uBoost;
  // rounded corners of the tube and a soft vignette
  vec2 q = abs(pos * 2.0 - 1.0);
  vec2 r = max(q - (1.0 - 0.06 * uCurve), 0.0) / max(0.06 * uCurve, 1e-4);
  float corner = uCurve > 0.0 ? 1.0 - smoothstep(0.86, 1.0, length(r)) : 1.0;
  float edge = step(q.x, 1.0) * step(q.y, 1.0);
  vec2 v = pos * (1.0 - pos);
  float vig = pow(clamp(v.x * v.y * 16.0, 0.0, 1.0), 0.08 + 0.1 * uCurve);
  gl_FragColor = vec4(sqrt(max(col, 0.0)) * corner * edge * vig, 1.0);
}`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('CRT shader: ' + gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('CRT shader link failed');
    // afterglow pass: out = max(new, previous * decay), in linear light
    const pfs = `precision highp float; uniform sampler2D uCur, uAcc; uniform vec2 uSrc; uniform float uDecay;
void main(){ vec2 uv = gl_FragCoord.xy / uSrc; vec3 c = texture2D(uCur, uv).rgb, a = texture2D(uAcc, uv).rgb;
  gl_FragColor = vec4(sqrt(max(c * c, a * a * uDecay)), 1.0); }`;
    const pprog = gl.createProgram();
    gl.attachShader(pprog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pprog, sh(gl.FRAGMENT_SHADER, pfs));
    gl.linkProgram(pprog);
    if (!gl.getProgramParameter(pprog, gl.LINK_STATUS)) throw new Error('CRT afterglow shader link failed');
    this.prog = prog; this.pprog = pprog;
    this.pu = {};
    for (const n of ['uCur', 'uAcc', 'uSrc', 'uDecay']) this.pu[n] = gl.getUniformLocation(pprog, n);
    gl.useProgram(pprog);
    gl.uniform1i(this.pu.uCur, 0); gl.uniform1i(this.pu.uAcc, 1); gl.uniform2f(this.pu.uSrc, VP_W, VP_H);
    gl.useProgram(prog);
    this.u = {};
    for (const n of ['uTex', 'uSrc', 'uCrop', 'uCurve', 'uMask', 'uScanK', 'uBoost']) this.u[n] = gl.getUniformLocation(prog, n);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const mkTex = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, VP_W, VP_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      return t;
    };
    this.acc = [mkTex(), mkTex()].map(t => {
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return ok ? { t, fb } : null;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!this.acc[0] || !this.acc[1]) this.acc = null;      // no render-to-texture: afterglow stays off
    this.cur = 0;
    this.tex = mkTex();
    gl.uniform1i(this.u.uTex, 0);
    gl.uniform2f(this.u.uSrc, VP_W, VP_H);
    gl.uniform4f(this.u.uCrop, 9, 5, 320, 240);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; if (this.onlost) this.onlost(); });
  }
  setCurve(c) { this.curve = c; }
  setGlow(on) { this.glow = on && this.acc ? 0.22 : 0; }   // share of the previous frame's light (linear) that is left
  resize() {
    const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return dpr;
  }
  // fresh = a new emulator frame (redraws after a resize must not age the afterglow)
  draw(bytes, fresh) {
    if (this.lost) return;
    const gl = this.gl, dpr = this.resize(), h = this.canvas.height;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (fresh !== false) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, VP_W, VP_H, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (this.glow) {
      if (fresh !== false) {
        const src = this.acc[this.cur], dst = this.acc[this.cur ^ 1];
        gl.useProgram(this.pprog);
        gl.uniform1f(this.pu.uDecay, this.glow);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src.t);
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
        gl.viewport(0, 0, VP_W, VP_H);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(this.prog);
        this.cur ^= 1;
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.acc[this.cur].t);
    }
    gl.viewport(0, 0, this.canvas.width, h);
    const perLine = h / 240;                                   // device pixels per scanline
    gl.uniform1f(this.u.uCurve, this.curve);
    gl.uniform1f(this.u.uScanK, Math.max(0.25, Math.min(1, (perLine - 1) / 2)));
    gl.uniform1f(this.u.uMask, dpr >= 1.5 ? 0.8 : 0.45);
    gl.uniform1f(this.u.uBoost, 1.55);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
