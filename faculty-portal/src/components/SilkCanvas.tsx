"use client";

import { useEffect, useRef } from "react";

/**
 * Full-screen moving silk, drawn with a small WebGL fragment shader.
 * Light pearl fabric with soft jade-grey folds that drift continuously and
 * ripple gently around the pointer, like cloth responding to touch.
 * Falls back to the CSS gradient behind it when WebGL is unavailable, and
 * renders a single still frame for prefers-reduced-motion.
 */
const VERTEX = `
attribute vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uPointer;
uniform float uTouch;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float silk(vec2 uv, float t) {
  vec2 q = uv;
  q.y += 0.035 * sin(7.0 * q.x - t * 0.9);
  q.x += 0.02 * sin(5.0 * q.y + t * 0.6);
  float folds = sin(4.2 * (q.x + q.y + cos(2.6 * q.x + 4.1 * q.y) + 0.018 * t)
              + sin(11.0 * (q.x + q.y - 0.06 * t)));
  return 0.5 + 0.5 * folds;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float aspect = uRes.x / uRes.y;
  vec2 uv = frag / uRes;
  uv.x *= aspect;
  // Rotate the weave a little so folds fall diagonally.
  float a = -0.42;
  uv = mat2(cos(a), -sin(a), sin(a), cos(a)) * uv * 1.15;

  // Touch: a soft swell of the fabric around the pointer.
  vec2 pointer = uPointer;
  pointer.x *= aspect;
  pointer = mat2(cos(a), -sin(a), sin(a), cos(a)) * pointer * 1.15;
  vec2 d = uv - pointer;
  float r = length(d);
  float swell = uTouch * exp(-r * r * 18.0);
  uv += normalize(d + 1e-4) * swell * 0.06 * sin(r * 26.0 - uTime * 3.0);

  float t = uTime;
  float s = silk(uv, t);
  // Lighting from the fold slope: crests catch light, troughs fall into shade.
  float e = 0.004;
  float sx = silk(uv + vec2(e, 0.0), t) - s;
  float sy = silk(uv + vec2(0.0, e), t) - s;
  vec3 n = normalize(vec3(-sx / e * 0.06, -sy / e * 0.06, 1.0));
  vec3 lightDir = normalize(vec3(-0.45, 0.55, 0.7));
  float diffuse = clamp(dot(n, lightDir), 0.0, 1.0);
  float spec = pow(clamp(dot(reflect(-lightDir, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 22.0);

  vec3 pearl = vec3(0.972, 0.982, 0.968);
  vec3 shade = vec3(0.80, 0.865, 0.83);
  vec3 jade = vec3(0.72, 0.86, 0.78);
  vec3 col = mix(shade, pearl, smoothstep(0.15, 0.95, diffuse));
  col = mix(col, jade, 0.18 * (1.0 - s) * (1.0 - uv.y * 0.25));
  col += vec3(1.0) * spec * 0.55;
  col += swell * 0.05;
  // Very fine weave grain so the sheen reads as fabric, not plastic.
  col += (hash(frag + floor(uTime * 24.0)) - 0.5) * 0.012;
  // Gentle vignette toward the edges.
  vec2 v = frag / uRes - 0.5;
  col *= 1.0 - dot(v, v) * 0.18;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function SilkCanvas({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false, powerPreference: "low-power" });
    if (!gl) return;

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, "uRes");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uPointer = gl.getUniformLocation(program, "uPointer");
    const uTouch = gl.getUniformLocation(program, "uTouch");

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5, touch: 0, target: 0 };

    const resize = () => {
      // Render at reduced resolution: silk is soft, and this keeps it cheap.
      const scale = Math.min(window.devicePixelRatio || 1, 1.5) * 0.42;
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.tx = (event.clientX - rect.left) / rect.width;
      pointer.ty = 1 - (event.clientY - rect.top) / rect.height;
      pointer.target = 1;
    };
    const onLeave = () => { pointer.target = 0; };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerleave", onLeave);
    document.addEventListener("mouseleave", onLeave);

    let frame = 0;
    let running = true;
    const start = performance.now();
    let last = 0;
    const draw = (now: number) => {
      // Cap at ~30 fps: silk moves slowly, so this halves GPU work unnoticed.
      if (!reduce && now - last < 32) { frame = requestAnimationFrame(draw); return; }
      last = now;
      const t = reduce ? 12 : (now - start) / 1000;
      // Ease the pointer so the fabric trails the hand instead of snapping.
      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;
      pointer.touch += (pointer.target - pointer.touch) * 0.04;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t);
      gl.uniform2f(uPointer, pointer.x, pointer.y);
      gl.uniform1f(uTouch, reduce ? 0 : pointer.touch);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (running && !reduce) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    // Pause while the tab is hidden.
    const onVisibility = () => {
      if (document.hidden) { running = false; cancelAnimationFrame(frame); }
      else if (!running) { running = true; frame = requestAnimationFrame(draw); }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("mouseleave", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
