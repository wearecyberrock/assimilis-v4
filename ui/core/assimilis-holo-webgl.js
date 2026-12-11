/* ==========================================================================
   Assimilis Holo WebGL2 GPU Renderer (25,000+ Particles & CAD Wireframes)
   Renders hardware-accelerated 3D holographic point clouds + sharp CAD
   wireframe edges beneath Holo Studio's 2D vector annotations & HUD rings.
   Gracefully falls back to Canvas 2D when WebGL2 is unavailable.
   Respects Graphite flat theme (zero glow, standard alpha blend).
   ========================================================================== */
(function (root) {
  'use strict';
  if (root && root.AssimilisHoloWebGL) return;

  const PT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aSize;
layout(location = 2) in vec4 aColor;

uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uScale;
uniform float uCamF;
uniform float uDpr;

out vec4 vColor;
out float vDepth;

void main() {
  float persp = uCamF / max(0.35, (uCamF + aPos.z));
  float sx = uCenter.x + aPos.x * uScale * persp;
  float sy = uCenter.y + aPos.y * uScale * persp;
  float ndcX = (sx / uRes.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (sy / uRes.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, clamp(aPos.z * 0.25, -0.95, 0.95), 1.0);
  gl_PointSize = clamp(aSize * persp * uDpr, 1.25, 22.0);
  vColor = aColor;
  vDepth = clamp(0.58 - aPos.z * 0.44, 0.0, 1.0);
}`;

  const PT_FS = `#version 300 es
precision mediump float;
in vec4 vColor;
in float vDepth;
uniform float uFlat;
uniform float uSharp;
out vec4 outColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float mask;
  if (uFlat > 0.5 || uSharp > 0.5) {
    // Crisp zero-glow disc for Graphite flat look & True-Color photo detail
    mask = 1.0 - smoothstep(0.58, 1.0, r2);
    outColor = vec4(vColor.rgb, vColor.a * mask);
  } else {
    // Soft glowing holographic core + halo
    float core = exp(-r2 * 6.8);
    float halo = exp(-r2 * 2.3) * 0.48;
    float alpha = clamp((core + halo) * vColor.a, 0.0, 1.0);
    vec3 rgb = mix(vColor.rgb, vec3(1.0), core * 0.32 * vDepth);
    outColor = vec4(rgb, alpha);
  }
}`;

  const WIRE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aAccent;

uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uScale;
uniform float uCamF;
uniform float uYaw;
uniform float uPitch;
uniform float uRoll;

out float vAccent;
out float vDepth;

void main() {
  float cr = cos(uRoll), sr = sin(uRoll);
  vec3 p = aPos;
  if (abs(uRoll) > 0.0001) {
    p = vec3(p.x * cr - p.y * sr, p.x * sr + p.y * cr, p.z);
  }
  float cy = cos(uYaw), sy = sin(uYaw);
  float cp = cos(uPitch), sp = sin(uPitch);
  float x1 = p.x * cy + p.z * sy;
  float z1 = -p.x * sy + p.z * cy;
  float y2 = p.y * cp - z1 * sp;
  float z2 = p.y * sp + z1 * cp;
  float persp = uCamF / max(0.35, (uCamF + z2));
  float sx = uCenter.x + x1 * uScale * persp;
  float sy2 = uCenter.y + y2 * uScale * persp;
  float ndcX = (sx / uRes.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (sy2 / uRes.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, clamp(z2 * 0.25, -0.95, 0.95), 1.0);
  vAccent = aAccent;
  vDepth = clamp(0.58 - z2 * 0.44, 0.0, 1.0);
}`;

  const WIRE_FS = `#version 300 es
precision mediump float;
in float vAccent;
in float vDepth;
uniform vec3 uLine;
uniform vec3 uGlow;
uniform float uFlat;
out vec4 outColor;

void main() {
  vec3 rgb = mix(uLine, uGlow, step(0.5, vAccent));
  float baseA = uFlat > 0.5 ? mix(0.42, 0.72, step(0.5, vAccent)) : mix(0.28, 0.54, step(0.5, vAccent));
  float a = baseA * (0.48 + 0.52 * vDepth);
  outColor = vec4(rgb, a);
}`;

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function link(gl, vsSrc, fsSrc) {
    const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); return null; }
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      gl.deleteProgram(p);
      return null;
    }
    return p;
  }

  function createRenderer(canvas) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        depth: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      });
    } catch (_) { gl = null; }
    if (!gl) return null;

    const ptProg = link(gl, PT_VS, PT_FS);
    const wireProg = link(gl, WIRE_VS, WIRE_FS);
    if (!ptProg || !wireProg) {
      if (ptProg) gl.deleteProgram(ptProg);
      if (wireProg) gl.deleteProgram(wireProg);
      return null;
    }

    // Particle VAO/VBO (interleaved 8 floats per particle: x,y,z,size,r,g,b,a)
    const ptVao = gl.createVertexArray();
    const ptVbo = gl.createBuffer();
    gl.bindVertexArray(ptVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, ptVbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);

    // Wireframe VAO/VBO (4 floats per vertex: x,y,z,accent)
    const wireVao = gl.createVertexArray();
    const wireVbo = gl.createBuffer();
    gl.bindVertexArray(wireVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, wireVbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);

    const ptLoc = {
      uRes: gl.getUniformLocation(ptProg, 'uRes'),
      uCenter: gl.getUniformLocation(ptProg, 'uCenter'),
      uScale: gl.getUniformLocation(ptProg, 'uScale'),
      uCamF: gl.getUniformLocation(ptProg, 'uCamF'),
      uDpr: gl.getUniformLocation(ptProg, 'uDpr'),
      uFlat: gl.getUniformLocation(ptProg, 'uFlat'),
      uSharp: gl.getUniformLocation(ptProg, 'uSharp')
    };
    const wireLoc = {
      uRes: gl.getUniformLocation(wireProg, 'uRes'),
      uCenter: gl.getUniformLocation(wireProg, 'uCenter'),
      uScale: gl.getUniformLocation(wireProg, 'uScale'),
      uCamF: gl.getUniformLocation(wireProg, 'uCamF'),
      uYaw: gl.getUniformLocation(wireProg, 'uYaw'),
      uPitch: gl.getUniformLocation(wireProg, 'uPitch'),
      uRoll: gl.getUniformLocation(wireProg, 'uRoll'),
      uLine: gl.getUniformLocation(wireProg, 'uLine'),
      uGlow: gl.getUniformLocation(wireProg, 'uGlow'),
      uFlat: gl.getUniformLocation(wireProg, 'uFlat')
    };

    let packed = new Float32Array(0);
    let ptVboCapFloats = 0;
    let uploadedWireVer = -1;
    let wireVertCount = 0;
    let cssW = 1, cssH = 1, curDpr = 1;
    let lost = false;

    const onLost = (e) => { e.preventDefault(); lost = true; };
    const onRestored = () => { lost = false; uploadedWireVer = -1; ptVboCapFloats = 0; };
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);

    function resize(w, h, dpr) {
      if (lost) return;
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      curDpr = Math.max(1, Math.min(2, dpr || 1));
      const pw = Math.round(cssW * curDpr);
      const ph = Math.round(cssH * curDpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function render(buf, C, v, ballR) {
      if (lost || !buf || !C) return false;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);

      const isFlat = !!C.flat;
      const useTrue = !!buf.useTrueColor;
      const lineR = C.line[0] / 255, lineG = C.line[1] / 255, lineB = C.line[2] / 255;
      const glowR = C.glow[0] / 255, glowG = C.glow[1] / 255, glowB = C.glow[2] / 255;
      const hotR  = C.hot[0]  / 255, hotG  = C.hot[1]  / 255, hotB  = C.hot[2]  / 255;

      // 1. CAD Wireframe pass (underneath particles)
      if (buf.wire && buf.wire.length >= 8) {
        if (buf.wireVersion !== uploadedWireVer) {
          gl.bindBuffer(gl.ARRAY_BUFFER, wireVbo);
          gl.bufferData(gl.ARRAY_BUFFER, buf.wire, gl.STATIC_DRAW);
          wireVertCount = Math.floor(buf.wire.length / 4);
          uploadedWireVer = buf.wireVersion;
        }
        if (wireVertCount >= 2) {
          gl.blendFunc(gl.SRC_ALPHA, isFlat ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
          gl.useProgram(wireProg);
          gl.bindVertexArray(wireVao);
          gl.uniform2f(wireLoc.uRes, cssW, cssH);
          gl.uniform2f(wireLoc.uCenter, v.cx, v.cy);
          gl.uniform1f(wireLoc.uScale, ballR);
          gl.uniform1f(wireLoc.uCamF, buf.view.camF || 3.1);
          gl.uniform1f(wireLoc.uYaw, buf.view.yaw || 0);
          gl.uniform1f(wireLoc.uPitch, buf.view.pitch || 0);
          gl.uniform1f(wireLoc.uRoll, buf.gearRoll || 0);
          gl.uniform3f(wireLoc.uLine, lineR, lineG, lineB);
          gl.uniform3f(wireLoc.uGlow, glowR, glowG, glowB);
          gl.uniform1f(wireLoc.uFlat, isFlat ? 1.0 : 0.0);
          gl.drawArrays(gl.LINES, 0, wireVertCount);
        }
      }

      // 2. Particle point-sprite pass (up to 25,000+ particles in 1 GPU draw call)
      const N = buf.count;
      if (packed.length < N * 8) packed = new Float32Array(N * 8);
      const { px, py, pz, pSize, pTint, pAccent, pScout, pHasColor, pR, pG, pB } = buf;
      const isGlyph = !!buf.isGlyph;
      const isText = !!buf.isText;
      const isImage = buf.mode === 'image';
      const isMesh = buf.mode === 'mesh';
      const hasWire = !!(buf.wire && buf.wire.length >= 8 && !isMesh);
      // Adapt point sprite diameter cleanly across 1,200 -> 25,000 density
      const densScale = N >= 18000 ? 0.52 : (N >= 6000 ? (hasWire ? 0.54 : 0.72) : 1.0);
      const modeScale = isText ? 0.64 : (isImage ? 0.76 : (isMesh ? 0.72 : (buf.is3D ? 0.74 : 0.86)));
      const spriteBoost = (isFlat || useTrue) ? 1.45 : 2.75;
      const szUnit = Math.max(0.82, Math.min(2.10, ballR / 52)) * modeScale * densScale * spriteBoost;
      const alphaScale = (isFlat || useTrue)
        ? (hasWire && N >= 6000 ? 0.78 : 0.94)
        : (N >= 18000 ? 0.48 : (N >= 6000 ? (hasWire ? 0.42 : 0.68) : 0.88));

      for (let i = 0; i < N; i += 1) {
        const z = pz[i];
        const depth = Math.max(0, Math.min(1, 0.58 - z * 0.44));
        const scoutDim = (isGlyph && pScout[i]) ? 0.30 : 1.0;
        const isAcc = isGlyph && pAccent[i];
        const tint = pTint[i];
        let r, g, b;
        if (useTrue && pHasColor[i]) {
          r = pR[i] / 255; g = pG[i] / 255; b = pB[i] / 255;
        } else if (isAcc || depth > 0.82 || tint === 0) {
          r = hotR; g = hotG; b = hotB;
        } else if (tint === 1) {
          r = glowR; g = glowG; b = glowB;
        } else {
          r = lineR; g = lineG; b = lineB;
        }
        const o = i * 8;
        packed[o]     = px[i];
        packed[o + 1] = py[i];
        packed[o + 2] = z;
        packed[o + 3] = szUnit * pSize[i] * (0.60 + 0.52 * depth);
        packed[o + 4] = r;
        packed[o + 5] = g;
        packed[o + 6] = b;
        packed[o + 7] = Math.min(1.0, (0.28 + 0.70 * depth) * scoutDim * alphaScale);
      }

      gl.blendFunc(gl.SRC_ALPHA, (isFlat || useTrue) ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
      gl.useProgram(ptProg);
      gl.bindVertexArray(ptVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, ptVbo);
      const neededFloats = N * 8;
      if (neededFloats > ptVboCapFloats) {
        ptVboCapFloats = Math.max(neededFloats, ptVboCapFloats * 2, 16384);
        gl.bufferData(gl.ARRAY_BUFFER, ptVboCapFloats * 4, gl.STREAM_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, packed.subarray(0, neededFloats));
      gl.uniform2f(ptLoc.uRes, cssW, cssH);
      gl.uniform2f(ptLoc.uCenter, v.cx, v.cy);
      gl.uniform1f(ptLoc.uScale, ballR);
      gl.uniform1f(ptLoc.uCamF, buf.view.camF || 3.1);
      gl.uniform1f(ptLoc.uDpr, curDpr);
      gl.uniform1f(ptLoc.uFlat, isFlat ? 1.0 : 0.0);
      gl.uniform1f(ptLoc.uSharp, (useTrue || (isImage && N >= 6000)) ? 1.0 : 0.0);
      gl.drawArrays(gl.POINTS, 0, N);
      gl.bindVertexArray(null);
      return true;
    }

    function destroy() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      try {
        gl.deleteVertexArray(ptVao); gl.deleteBuffer(ptVbo);
        gl.deleteVertexArray(wireVao); gl.deleteBuffer(wireVbo);
        gl.deleteProgram(ptProg); gl.deleteProgram(wireProg);
      } catch (_) {}
      lost = true;
    }

    return {
      isReady() { return !lost; },
      resize,
      render,
      destroy
    };
  }

  // ==========================================================================
  // WebGL2 Parametric CAD Hologram Renderer (Fresnel Glass + Laser Cut + Wire)
  // ==========================================================================
  const CAD_FACE_VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec3 aNorm;
  uniform vec2 uRes;
  uniform float uScale;
  uniform float uYaw;
  uniform float uPitch;
  uniform float uSpinY;
  uniform vec3 uOffset;
  out vec3 vNorm;
  out vec3 vWorld;
  out float vDepth;
  void main() {
    float cs = cos(uSpinY), ss = sin(uSpinY);
    vec3 p0 = vec3(aPos.x * cs - aPos.z * ss, aPos.y, aPos.x * ss + aPos.z * cs) + uOffset;
    vec3 n0 = vec3(aNorm.x * cs - aNorm.z * ss, aNorm.y, aNorm.x * ss + aNorm.z * cs);
    vWorld = p0;

    float cy = cos(uYaw), sy = sin(uYaw);
    float cp = cos(uPitch), sp = sin(uPitch);
    vec3 p1 = vec3(p0.x * cy - p0.z * sy, p0.y, p0.x * sy + p0.z * cy);
    vec3 p2 = vec3(p1.x, p1.y * cp - p1.z * sp, p1.y * sp + p1.z * cp);

    vec3 n1 = vec3(n0.x * cy - n0.z * sy, n0.y, n0.x * sy + n0.z * cy);
    vNorm = normalize(vec3(n1.x, n1.y * cp - n1.z * sp, n1.y * sp + n1.z * cp));

    float dist = 4.8;
    float persp = dist / max(1.1, dist - p2.z);
    float sx = (p2.x * uScale * persp) / max(1.0, uRes.x * 0.5);
    float sy2 = (p2.y * uScale * persp) / max(1.0, uRes.y * 0.5);
    float ndcZ = clamp(-p2.z * 0.22, -0.95, 0.95);
    vDepth = clamp(0.58 + p2.z * 0.22, 0.2, 1.0);
    gl_Position = vec4(sx, sy2, ndcZ, 1.0);
  }`;

  const CAD_FACE_FS = `#version 300 es
  precision highp float;
  in vec3 vNorm;
  in vec3 vWorld;
  in float vDepth;
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uFlat;
  uniform float uHighlight;
  uniform float uDim;
  uniform float uAlpha;
  uniform int uClipAxis;
  uniform float uClipVal;
  uniform float uClipOn;
  out vec4 outColor;
  void main() {
    float cCoord = (uClipAxis == 0) ? vWorld.x : ((uClipAxis == 1) ? vWorld.y : vWorld.z);
    if (uClipOn > 0.5 && cCoord > uClipVal) discard;

    vec3 N = normalize(vNorm);
    float ndv = abs(dot(N, vec3(0.0, 0.0, 1.0)));
    float fresnel = pow(1.0 - ndv, 2.0);
    float keyLight = 0.55 + 0.45 * max(0.0, dot(N, normalize(vec3(0.45, 0.72, 0.52))));
    float seam = (uClipOn > 0.5) ? smoothstep(0.055, 0.0, abs(uClipVal - cCoord)) : 0.0;

    if (uFlat > 0.5) {
      vec3 col = mix(uColor * (0.48 + 0.48 * keyLight), uHot, 0.14 * uHighlight + 0.75 * seam);
      float a = clamp((0.36 + 0.16 * uHighlight + 0.5 * seam) * uAlpha * uDim, 0.05, 0.95);
      outColor = vec4(col, a);
    } else {
      vec3 col = mix(uColor * (0.65 + 0.4 * keyLight), uHot, clamp(fresnel * 0.65 + uHighlight * 0.35 + seam * 0.9, 0.0, 1.0));
      float a = clamp((0.10 + fresnel * 0.34 + uHighlight * 0.18 + seam * 0.85) * uAlpha * vDepth * uDim, 0.03, 0.96);
      outColor = vec4(col, a);
    }
  }`;

  const CAD_EDGE_VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPos;
  uniform vec2 uRes;
  uniform float uScale;
  uniform float uYaw;
  uniform float uPitch;
  uniform float uSpinY;
  uniform vec3 uOffset;
  out vec3 vWorld;
  out float vDepth;
  void main() {
    float cs = cos(uSpinY), ss = sin(uSpinY);
    vec3 p0 = vec3(aPos.x * cs - aPos.z * ss, aPos.y, aPos.x * ss + aPos.z * cs) + uOffset;
    vWorld = p0;
    float cy = cos(uYaw), sy = sin(uYaw);
    float cp = cos(uPitch), sp = sin(uPitch);
    vec3 p1 = vec3(p0.x * cy - p0.z * sy, p0.y, p0.x * sy + p0.z * cy);
    vec3 p2 = vec3(p1.x, p1.y * cp - p1.z * sp, p1.y * sp + p1.z * cp);
    float dist = 4.8;
    float persp = dist / max(1.1, dist - p2.z);
    float sx = (p2.x * uScale * persp) / max(1.0, uRes.x * 0.5);
    float sy2 = (p2.y * uScale * persp) / max(1.0, uRes.y * 0.5);
    float ndcZ = clamp(-p2.z * 0.22 - 0.002, -0.98, 0.98);
    vDepth = clamp(0.45 + p2.z * 0.26, 0.24, 1.0);
    gl_Position = vec4(sx, sy2, ndcZ, 1.0);
  }`;

  const CAD_EDGE_FS = `#version 300 es
  precision highp float;
  in vec3 vWorld;
  in float vDepth;
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uDim;
  uniform int uClipAxis;
  uniform float uClipVal;
  uniform float uClipOn;
  out vec4 outColor;
  void main() {
    float cCoord = (uClipAxis == 0) ? vWorld.x : ((uClipAxis == 1) ? vWorld.y : vWorld.z);
    if (uClipOn > 0.5 && cCoord > uClipVal) discard;
    outColor = vec4(uColor, clamp(uAlpha * vDepth * uDim, 0.08, 1.0));
  }`;

  function createCadRenderer(canvas) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true, antialias: true, depth: true, premultipliedAlpha: false, powerPreference: 'high-performance'
      });
    } catch (_) { gl = null; }
    if (!gl) return null;

    const faceProg = link(gl, CAD_FACE_VS, CAD_FACE_FS);
    const edgeProg = link(gl, CAD_EDGE_VS, CAD_EDGE_FS);
    if (!faceProg || !edgeProg) {
      if (faceProg) gl.deleteProgram(faceProg);
      if (edgeProg) gl.deleteProgram(edgeProg);
      return null;
    }

    const fLoc = {
      uRes: gl.getUniformLocation(faceProg, 'uRes'),
      uScale: gl.getUniformLocation(faceProg, 'uScale'),
      uYaw: gl.getUniformLocation(faceProg, 'uYaw'),
      uPitch: gl.getUniformLocation(faceProg, 'uPitch'),
      uSpinY: gl.getUniformLocation(faceProg, 'uSpinY'),
      uOffset: gl.getUniformLocation(faceProg, 'uOffset'),
      uColor: gl.getUniformLocation(faceProg, 'uColor'),
      uHot: gl.getUniformLocation(faceProg, 'uHot'),
      uFlat: gl.getUniformLocation(faceProg, 'uFlat'),
      uHighlight: gl.getUniformLocation(faceProg, 'uHighlight'),
      uDim: gl.getUniformLocation(faceProg, 'uDim'),
      uAlpha: gl.getUniformLocation(faceProg, 'uAlpha'),
      uClipAxis: gl.getUniformLocation(faceProg, 'uClipAxis'),
      uClipVal: gl.getUniformLocation(faceProg, 'uClipVal'),
      uClipOn: gl.getUniformLocation(faceProg, 'uClipOn')
    };
    const eLoc = {
      uRes: gl.getUniformLocation(edgeProg, 'uRes'),
      uScale: gl.getUniformLocation(edgeProg, 'uScale'),
      uYaw: gl.getUniformLocation(edgeProg, 'uYaw'),
      uPitch: gl.getUniformLocation(edgeProg, 'uPitch'),
      uSpinY: gl.getUniformLocation(edgeProg, 'uSpinY'),
      uOffset: gl.getUniformLocation(edgeProg, 'uOffset'),
      uColor: gl.getUniformLocation(edgeProg, 'uColor'),
      uAlpha: gl.getUniformLocation(edgeProg, 'uAlpha'),
      uDim: gl.getUniformLocation(edgeProg, 'uDim'),
      uClipAxis: gl.getUniformLocation(edgeProg, 'uClipAxis'),
      uClipVal: gl.getUniformLocation(edgeProg, 'uClipVal'),
      uClipOn: gl.getUniformLocation(edgeProg, 'uClipOn')
    };

    let partBuffers = [];
    let uploadedAssembly = null;
    let cssW = 1, cssH = 1, curDpr = 1;
    let lost = false;

    const onLost = (e) => { e.preventDefault(); lost = true; };
    const onRestored = () => { lost = false; uploadedAssembly = null; };
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);

    function freePartBuffers() {
      partBuffers.forEach((pb) => {
        try {
          if (pb.fVao) gl.deleteVertexArray(pb.fVao);
          if (pb.fVbo) gl.deleteBuffer(pb.fVbo);
          if (pb.eVao) gl.deleteVertexArray(pb.eVao);
          if (pb.eVbo) gl.deleteBuffer(pb.eVbo);
        } catch (_) {}
      });
      partBuffers = [];
    }

    function uploadAssembly(assembly) {
      if (lost || !assembly) return;
      if (uploadedAssembly === assembly) return;
      freePartBuffers();
      uploadedAssembly = assembly;

      (assembly.parts || []).forEach((part) => {
        const V = part.mesh.verts || [];
        const T = part.mesh.tris || [];
        const E = part.mesh.edges || [];

        // Build per-triangle vertices + face normals (6 floats per vertex)
        const fArr = new Float32Array(T.length * 18);
        let fi = 0;
        for (let i = 0; i < T.length; i++) {
          const a = V[T[i][0]], b = V[T[i][1]], c = V[T[i][2]];
          if (!a || !b || !c) continue;
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
          let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          const pts = [a, b, c];
          for (let k = 0; k < 3; k++) {
            fArr[fi++] = pts[k][0]; fArr[fi++] = pts[k][1]; fArr[fi++] = pts[k][2];
            fArr[fi++] = nx;        fArr[fi++] = ny;        fArr[fi++] = nz;
          }
        }
        let fVao = null, fVbo = null;
        const fCount = fi / 6;
        if (fCount > 0) {
          fVao = gl.createVertexArray();
          fVbo = gl.createBuffer();
          gl.bindVertexArray(fVao);
          gl.bindBuffer(gl.ARRAY_BUFFER, fVbo);
          gl.bufferData(gl.ARRAY_BUFFER, fArr.subarray(0, fi), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        }

        // Build crease edge line segments (3 floats per vertex)
        const eArr = new Float32Array(E.length * 6);
        let ei = 0;
        for (let i = 0; i < E.length; i++) {
          const a = V[E[i][0]], b = V[E[i][1]];
          if (!a || !b) continue;
          eArr[ei++] = a[0]; eArr[ei++] = a[1]; eArr[ei++] = a[2];
          eArr[ei++] = b[0]; eArr[ei++] = b[1]; eArr[ei++] = b[2];
        }
        let eVao = null, eVbo = null;
        const eCount = ei / 3;
        if (eCount > 0) {
          eVao = gl.createVertexArray();
          eVbo = gl.createBuffer();
          gl.bindVertexArray(eVao);
          gl.bindBuffer(gl.ARRAY_BUFFER, eVbo);
          gl.bufferData(gl.ARRAY_BUFFER, eArr.subarray(0, ei), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
        }
        gl.bindVertexArray(null);
        partBuffers.push({ part, fVao, fVbo, fCount, eVao, eVbo, eCount });
      });
    }

    function resize(w, h, dpr) {
      if (lost) return;
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      curDpr = Math.max(1, Math.min(2, dpr || 1));
      const pw = Math.round(cssW * curDpr), ph = Math.round(cssH * curDpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw; canvas.height = ph;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function render(assembly, opts) {
      if (lost || !assembly) return false;
      uploadAssembly(assembly);
      const o = opts || {};
      const C = o.colors || { c1: [230, 20, 120], c2: [144, 81, 225], hot: [255, 243, 251], flat: false };
      const isFlat = !!C.flat;
      const roleMap = {
        c1:  [C.c1[0] / 255, C.c1[1] / 255, C.c1[2] / 255],
        c2:  [C.c2[0] / 255, C.c2[1] / 255, C.c2[2] / 255],
        hot: [C.hot[0] / 255, C.hot[1] / 255, C.hot[2] / 255]
      };
      const hotRgb = roleMap.hot;
      const scale = Math.min(cssW, cssH) * 0.29 * (o.zoom || 1);
      const yaw = o.yaw || 0, pitch = o.pitch || 0;
      const ex = o.explode || 0;
      const t = o.time || 0;
      const clipOn = o.clipEnabled ? 1.0 : 0.0;
      const clipAxis = o.clipAxis === 'x' ? 0 : (o.clipAxis === 'z' ? 2 : 1);
      const clipVal = o.clipVal == null ? 1.5 : Number(o.clipVal);
      const selId = o.selectedPartId || '';
      const hovId = o.hoverPartId || '';

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      // Pass 1: Translucent Fresnel Glass Faces
      if (o.showSolid !== false) {
        gl.depthMask(isFlat);
        gl.blendFunc(gl.SRC_ALPHA, isFlat ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
        gl.useProgram(faceProg);
        gl.uniform2f(fLoc.uRes, cssW, cssH);
        gl.uniform1f(fLoc.uScale, scale);
        gl.uniform1f(fLoc.uYaw, yaw);
        gl.uniform1f(fLoc.uPitch, pitch);
        gl.uniform3f(fLoc.uHot, hotRgb[0], hotRgb[1], hotRgb[2]);
        gl.uniform1f(fLoc.uFlat, isFlat ? 1.0 : 0.0);
        gl.uniform1i(fLoc.uClipAxis, clipAxis);
        gl.uniform1f(fLoc.uClipVal, clipVal);
        gl.uniform1f(fLoc.uClipOn, clipOn);

        for (let i = 0; i < partBuffers.length; i++) {
          const pb = partBuffers[i];
          if (!pb.fVao || !pb.fCount) continue;
          const p = pb.part;
          const col = roleMap[p.role] || roleMap.c1;
          const eo = p.explode || [0, 0, 0];
          const spY = (p.spin && p.spin[1] && o.animate !== false) ? (t * p.spin[1]) : 0;
          const isFocus = (selId && p.id === selId) || (hovId && p.id === hovId);
          const dim = (selId && p.id !== selId) ? 0.24 : 1.0;

          gl.bindVertexArray(pb.fVao);
          gl.uniform1f(fLoc.uSpinY, spY);
          gl.uniform3f(fLoc.uOffset, eo[0] * ex, eo[1] * ex, eo[2] * ex);
          gl.uniform3f(fLoc.uColor, col[0], col[1], col[2]);
          gl.uniform1f(fLoc.uHighlight, isFocus ? 1.0 : 0.0);
          gl.uniform1f(fLoc.uDim, dim);
          gl.uniform1f(fLoc.uAlpha, o.solidAlpha || 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, pb.fCount);
        }
      }

      // Pass 2: Crisp Crease-Angle CAD Wireframe
      if (o.showWire !== false) {
        gl.depthMask(false);
        gl.blendFunc(gl.SRC_ALPHA, isFlat ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
        gl.useProgram(edgeProg);
        gl.uniform2f(eLoc.uRes, cssW, cssH);
        gl.uniform1f(eLoc.uScale, scale);
        gl.uniform1f(eLoc.uYaw, yaw);
        gl.uniform1f(eLoc.uPitch, pitch);
        gl.uniform1i(eLoc.uClipAxis, clipAxis);
        gl.uniform1f(eLoc.uClipVal, clipVal);
        gl.uniform1f(eLoc.uClipOn, clipOn);

        for (let i = 0; i < partBuffers.length; i++) {
          const pb = partBuffers[i];
          if (!pb.eVao || !pb.eCount) continue;
          const p = pb.part;
          const isFocus = (selId && p.id === selId) || (hovId && p.id === hovId);
          const col = isFocus ? hotRgb : (roleMap[p.role] || roleMap.c1);
          const eo = p.explode || [0, 0, 0];
          const spY = (p.spin && p.spin[1] && o.animate !== false) ? (t * p.spin[1]) : 0;
          const dim = (selId && p.id !== selId) ? 0.28 : 1.0;

          gl.bindVertexArray(pb.eVao);
          gl.uniform1f(eLoc.uSpinY, spY);
          gl.uniform3f(eLoc.uOffset, eo[0] * ex, eo[1] * ex, eo[2] * ex);
          gl.uniform3f(eLoc.uColor, col[0], col[1], col[2]);
          gl.uniform1f(eLoc.uAlpha, isFocus ? 0.96 : (isFlat ? 0.72 : 0.78));
          gl.uniform1f(eLoc.uDim, dim);
          gl.drawArrays(gl.LINES, 0, pb.eCount);
        }
      }

      gl.depthMask(true);
      gl.bindVertexArray(null);
      return true;
    }

    function destroy() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      freePartBuffers();
      try {
        gl.deleteProgram(faceProg);
        gl.deleteProgram(edgeProg);
      } catch (_) {}
      lost = true;
    }

    return {
      isReady() { return !lost; },
      resize,
      render,
      destroy
    };
  }

  const AssimilisHoloWebGL = { createRenderer, createCadRenderer };
  if (typeof module !== 'undefined' && module.exports) module.exports = AssimilisHoloWebGL;
  if (root) root.AssimilisHoloWebGL = AssimilisHoloWebGL;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
