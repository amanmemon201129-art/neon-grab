"use client";

import { useEffect, useRef, useCallback } from "react";

const ROUND_TIME = 60;
const TAU = Math.PI * 2;

const MODES: Record<
  number,
  {
    name: string;
    mult: number;
    speed: number;
    magnet: boolean;
    golden: boolean;
    color: string;
  }
> = {
  0: { name: "Normal", mult: 1, speed: 1, magnet: false, golden: false, color: "#e2e8f0" },
  1: { name: "Slow Motion", mult: 1, speed: 0.55, magnet: false, golden: false, color: "#22d3ee" },
  2: { name: "Double Score", mult: 2, speed: 1, magnet: false, golden: false, color: "#facc15" },
  3: { name: "Turbo", mult: 1, speed: 1.8, magnet: false, golden: false, color: "#fb923c" },
  4: { name: "Magnet", mult: 1, speed: 1, magnet: true, golden: false, color: "#a78bfa" },
  5: { name: "Golden Rush", mult: 2, speed: 1, magnet: false, golden: true, color: "#4ade80" },
};

const TARGET_COLORS = ["#22d3ee", "#f472b6", "#a78bfa", "#fb923c", "#34d399"];

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function dist(
  a: { x: number; y: number },
  b: { x: number; y: number }
) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function rand(min: number, max: number) {
  return Math.random() * (max - min) + min;
}

interface Target {
  x: number;
  y: number;
  r: number;
  value: number;
  golden: boolean;
  color: string;
  vx: number;
  vy: number;
  phase: number;
  collected: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  decay: number;
  size: number;
  color: string;
}

interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface Wave {
  x: number;
  y: number;
  r: number;
  max: number;
  color: string;
}

interface Star {
  x: number;
  y: number;
  r: number;
  ph: number;
}

interface GameState {
  started: boolean;
  gameOver: boolean;
  handDetected: boolean;
  landmarks: { x: number; y: number; z: number }[] | null;
  fingers: number;
  mode: (typeof MODES)[0];
  score: number;
  timeLeft: number;
  lastTime: number;
  controlSource: string;
  cameraInitiated: boolean;
  player: { x: number; y: number; tx: number; ty: number };
  pinch: boolean;
  prevPinch: boolean;
  targets: Target[];
  particles: Particle[];
  floaters: Floater[];
  waves: Wave[];
  stars: Star[];
  spawnTimer: number;
  goldenTimer: number;
  W: number;
  H: number;
}

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const gameWrapRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<GameState>({
    started: false,
    gameOver: false,
    handDetected: false,
    landmarks: null,
    fingers: 0,
    mode: MODES[0],
    score: 0,
    timeLeft: ROUND_TIME,
    lastTime: 0,
    controlSource: "webcam",
    cameraInitiated: false,
    player: { x: 0, y: 0, tx: 0, ty: 0 },
    pinch: false,
    prevPinch: false,
    targets: [],
    particles: [],
    floaters: [],
    waves: [],
    stars: [],
    spawnTimer: 0,
    goldenTimer: 0,
    W: 0,
    H: 0,
  });

  const handsRef = useRef<unknown>(null);
  const mpCameraRef = useRef<unknown>(null);
  const rafRef = useRef<number>(0);

  const elScoreRef = useRef<HTMLSpanElement>(null);
  const elTimerRef = useRef<HTMLSpanElement>(null);
  const elFingersRef = useRef<HTMLSpanElement>(null);
  const elModeRef = useRef<HTMLSpanElement>(null);
  const elModeChipRef = useRef<HTMLDivElement>(null);
  const elStatusRef = useRef<HTMLDivElement>(null);
  const elFinalRef = useRef<HTMLDivElement>(null);
  const elToastRef = useRef<HTMLDivElement>(null);
  const elAppRef = useRef<HTMLDivElement>(null);
  const elStartScreenRef = useRef<HTMLDivElement>(null);
  const elGameoverRef = useRef<HTMLDivElement>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    const t = elToastRef.current;
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => t.classList.add("hidden"), 5000);
  }, []);

  const showScreen = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (el) el.classList.remove("hidden");
  }, []);

  const hideScreen = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  }, []);

  const updateHud = useCallback(() => {
    const s = stateRef.current;
    if (elScoreRef.current) elScoreRef.current.textContent = String(s.score);
    if (elTimerRef.current) elTimerRef.current.textContent = String(Math.ceil(s.timeLeft));
    if (elFingersRef.current)
      elFingersRef.current.textContent = s.handDetected ? String(s.fingers) : "--";
    if (elModeChipRef.current) elModeChipRef.current.className = "chip mode-" + s.fingers;
    if (elModeRef.current) elModeRef.current.textContent = s.mode.name;

    if (elStatusRef.current) {
      if (s.controlSource === "mouse") {
        elStatusRef.current.textContent = "Mouse mode";
        elStatusRef.current.className = "chip status info";
      } else if (s.handDetected) {
        elStatusRef.current.textContent = "Hand detected";
        elStatusRef.current.className = "chip status ok";
      } else {
        elStatusRef.current.textContent = "No hand detected";
        elStatusRef.current.className = "chip status warn";
      }
    }
  }, []);

  const spawnBurst = useCallback(
    (x: number, y: number, color: string, n: number) => {
      const s = stateRef.current;
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU);
        const sp = rand(40, 220);
        s.particles.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 1,
          decay: rand(1.6, 3),
          size: rand(2, 5),
          color,
        });
      }
    },
    []
  );

  const spawnTrail = useCallback((x: number, y: number, color: string) => {
    stateRef.current.particles.push({
      x: x + rand(-6, 6),
      y: y + rand(-6, 6),
      vx: rand(-10, 10),
      vy: rand(-10, 10),
      life: 1,
      decay: 3.2,
      size: rand(1.5, 3.5),
      color,
    });
  }, []);

  const spawnFloater = useCallback(
    (x: number, y: number, text: string, color: string) => {
      stateRef.current.floaters.push({ x, y, text, color, life: 1.2 });
    },
    []
  );

  const spawnWave = useCallback((x: number, y: number, color: string) => {
    stateRef.current.waves.push({ x, y, r: 8, max: 120, color });
  }, []);

  const performPinch = useCallback(() => {
    const s = stateRef.current;
    if (!s.started || s.gameOver) return;

    const p = s.player;
    const radius = 24 + 16 + (s.mode.magnet ? 45 : 10);
    const collected = s.targets.filter(
      (t) => !t.collected && dist(p, t) <= radius
    );

    if (collected.length > 0) {
      let gain = 0;
      for (const t of collected) {
        t.collected = true;
        const value = t.value * s.mode.mult;
        gain += value;
        spawnBurst(t.x, t.y, t.color, 16);
        spawnFloater(t.x, t.y, "+" + value, t.color);
      }
      s.score += gain;
      updateHud();
    } else {
      spawnWave(p.x, p.y, s.mode.color);
    }
  }, [spawnBurst, spawnFloater, spawnWave, updateHud]);

  const spawnTarget = useCallback(
    (golden: boolean) => {
      const s = stateRef.current;
      const r = golden ? 18 : 15;
      const margin = 60;
      const t: Target = {
        x: rand(margin, s.W - margin),
        y: rand(margin, s.H - margin),
        r,
        value: golden ? 50 : 10,
        golden,
        color: golden
          ? "#fbbf24"
          : TARGET_COLORS[Math.floor(Math.random() * TARGET_COLORS.length)],
        vx: rand(-22, 22),
        vy: rand(-22, 22),
        phase: rand(0, TAU),
        collected: false,
      };
      if (dist(t, s.player) < 120) {
        t.x = clamp(t.x + rand(-80, 80), margin, s.W - margin);
        t.y = clamp(t.y + rand(-80, 80), margin, s.H - margin);
      }
      s.targets.push(t);
    },
    []
  );

  const countFingers = useCallback(
    (lm: { x: number; y: number; z: number }[]) => {
      const wrist = lm[0];
      const margin = 0.03;
      let count = 0;
      if (dist(lm[4], wrist) > dist(lm[3], wrist) + 0.02) count++;
      const fingers = [
        [8, 6],
        [12, 10],
        [16, 14],
        [20, 18],
      ];
      for (const [tip, pip] of fingers) {
        if (dist(lm[tip], wrist) > dist(lm[pip], wrist) + margin) count++;
      }
      return count;
    },
    []
  );

  const onResults = useCallback(
    (results: { multiHandLandmarks?: { x: number; y: number; z: number }[][] }) => {
      const s = stateRef.current;
      if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
        if (s.handDetected) {
          s.handDetected = false;
          s.fingers = 0;
          s.mode = MODES[0];
          s.pinch = false;
          s.prevPinch = false;
        }
        updateHud();
        return;
      }

      const lm = results.multiHandLandmarks[0];
      s.handDetected = true;
      s.landmarks = lm;

      const cp = lm[9];
      s.player.tx = cp.x * s.W;
      s.player.ty = cp.y * s.H;

      const pinchDist = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y);
      s.pinch = pinchDist < (s.pinch ? 0.06 : 0.045);
      if (s.pinch && !s.prevPinch) performPinch();
      s.prevPinch = s.pinch;

      s.fingers = countFingers(lm);
      s.mode = MODES[s.fingers];

      updateHud();
    },
    [performPinch, countFingers, updateHud]
  );

  const enableMouseFallback = useCallback(
    (reason: string) => {
      const s = stateRef.current;
      if (s.controlSource === "mouse") return;
      s.controlSource = "mouse";
      const canvas = canvasRef.current;
      const wrap = gameWrapRef.current;
      if (!canvas || !wrap) return;
      canvas.style.cursor = "crosshair";

      wrap.addEventListener("mousemove", (e) => {
        const r = wrap.getBoundingClientRect();
        s.player.tx = e.clientX - r.left;
        s.player.ty = e.clientY - r.top;
      });
      wrap.addEventListener("mousedown", () => {
        s.pinch = true;
        s.prevPinch = true;
        performPinch();
      });
      wrap.addEventListener("mouseup", () => {
        s.pinch = false;
      });
      updateHud();
    },
    [performPinch, updateHud]
  );

  const handleCameraError = useCallback(
    (err: unknown) => {
      let msg = "Could not start the webcam.";
      const name = (err as { name?: string })?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        msg = "Webcam permission denied. Please allow camera access and restart the game.";
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        msg = "No webcam was found on this device.";
      } else if (name === "NotReadableError" || name === "TrackStartError") {
        msg = "The webcam is being used by another application.";
      }
      showToast(msg + " You can still play with the mouse.");
      enableMouseFallback(msg);
    },
    [showToast, enableMouseFallback]
  );

  const initMediaPipe = useCallback(() => {
    const Hands = (window as unknown as Record<string, unknown>).Hands;
    const Camera = (window as unknown as Record<string, unknown>).Camera;
    if (typeof Hands === "undefined" || typeof Camera === "undefined") {
      showToast("MediaPipe could not load (check your internet connection).");
      enableMouseFallback("MediaPipe failed to load.");
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handsInstance: any = new (
      Hands as new (config: Record<string, unknown>) => unknown
    )({
      locateFile: (file: string) =>
        "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/" + file,
    });
    handsInstance.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      selfieMode: true,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    handsInstance.onResults(onResults);
    handsRef.current = handsInstance;

    const videoEl = videoRef.current;
    if (!videoEl) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cameraInstance: any = new (
      Camera as new (
        el: HTMLVideoElement,
        config: Record<string, unknown>
      ) => unknown
    )(videoEl, {
      onFrame: async () => {
        if (!handsRef.current) return;
        try {
          await (handsRef.current as { send: (data: unknown) => Promise<void> }).send({
            image: videoEl,
          });
        } catch {
          // ignore failed frames
        }
      },
      width: 640,
      height: 480,
    });
    mpCameraRef.current = cameraInstance;
  }, [onResults, showToast, enableMouseFallback]);

  const startCamera = useCallback(async () => {
    const s = stateRef.current;
    if (s.cameraInitiated) return;
    if (!mpCameraRef.current) {
      enableMouseFallback("Camera unavailable.");
      return;
    }
    s.cameraInitiated = true;
    try {
      await (mpCameraRef.current as { start: () => Promise<void> }).start();
      s.controlSource = "webcam";
    } catch (err) {
      s.cameraInitiated = false;
      handleCameraError(err);
    }
  }, [enableMouseFallback, handleCameraError]);

  const updateParticles = useCallback((dt: number) => {
    const s = stateRef.current;
    for (const p of s.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.life -= p.decay * dt;
    }
    s.particles = s.particles.filter((p) => p.life > 0);
  }, []);

  const updateFloaters = useCallback((dt: number) => {
    const s = stateRef.current;
    for (const f of s.floaters) {
      f.y -= 34 * dt;
      f.life -= dt;
    }
    s.floaters = s.floaters.filter((f) => f.life > 0);
  }, []);

  const updateWaves = useCallback((dt: number) => {
    const s = stateRef.current;
    for (const w of s.waves) {
      w.r += 240 * dt;
    }
    s.waves = s.waves.filter((w) => w.r < w.max);
  }, []);

  const update = useCallback(
    (dt: number) => {
      const s = stateRef.current;
      const p = s.player;
      const mode = s.mode;

      const k = 1 - Math.exp(-6 * mode.speed * dt);
      p.x += (p.tx - p.x) * k;
      p.y += (p.ty - p.y) * k;
      p.x = clamp(p.x, 26, s.W - 26);
      p.y = clamp(p.y, 26, s.H - 26);

      if (!s.gameOver) spawnTrail(p.x, p.y, mode.color);

      s.spawnTimer += dt;
      const normalCount = s.targets.filter((t) => !t.golden && !t.collected).length;
      if (s.spawnTimer > 0.5 && normalCount < 7) {
        s.spawnTimer = 0;
        spawnTarget(false);
      }

      s.goldenTimer += dt;
      const goldenCount = s.targets.filter((t) => t.golden && !t.collected).length;
      if (mode.golden && s.goldenTimer > 1.4 && goldenCount < 2) {
        s.goldenTimer = 0;
        spawnTarget(true);
      }

      for (const t of s.targets) {
        if (t.collected) continue;
        t.x += t.vx * dt;
        t.y += t.vy * dt;
        if (t.x < t.r || t.x > s.W - t.r) t.vx *= -1;
        if (t.y < t.r || t.y > s.H - t.r) t.vy *= -1;

        if (mode.magnet) {
          const dx = p.x - t.x;
          const dy = p.y - t.y;
          const d = Math.hypot(dx, dy) || 1;
          if (d > 40 && d < 320) {
            t.x += (dx / d) * 110 * dt;
            t.y += (dy / d) * 110 * dt;
          }
        }
      }
      s.targets = s.targets.filter((t) => !t.collected);

      updateParticles(dt);
      updateFloaters(dt);
      updateWaves(dt);
    },
    [spawnTrail, spawnTarget, updateParticles, updateFloaters, updateWaves]
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = stateRef.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = ctx.createLinearGradient(0, 0, 0, s.H);
    bg.addColorStop(0, "#070b16");
    bg.addColorStop(1, "#0a1022");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s.W, s.H);

    // Stars
    if (s.stars.length === 0) {
      for (let i = 0; i < 70; i++) {
        s.stars.push({
          x: rand(0, s.W),
          y: rand(0, s.H),
          r: rand(0.6, 2),
          ph: rand(0, TAU),
        });
      }
    }
    for (const st of s.stars) {
      const a = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(performance.now() / 800 + st.ph));
      ctx.globalAlpha = a;
      ctx.fillStyle = "#9fd8e8";
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Magnet hint
    if (s.mode.magnet && !s.gameOver) {
      ctx.strokeStyle = "rgba(167, 139, 250, 0.35)";
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(s.player.x, s.player.y, 120, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Targets
    for (const t of s.targets) {
      const pulse = 1 + 0.12 * Math.sin(performance.now() / 300 + t.phase);
      const r = t.r * pulse;

      ctx.save();
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 18;
      ctx.fillStyle = t.color;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r * 2.1, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, 0, TAU);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(t.x - r * 0.25, t.y - r * 0.25, r * 0.32, 0, TAU);
      ctx.fill();

      ctx.fillStyle = "#0b0f1a";
      ctx.font = '700 11px "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(t.value), t.x, t.y + 0.5);
    }

    // Waves
    for (const w of s.waves) {
      const alpha = Math.max(0, 1 - w.r / w.max);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = w.color;
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.r, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Particles
    for (const p of s.particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Player
    if (s.started) {
      const now = performance.now() / 1000;
      const p = s.player;

      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 60);
      glow.addColorStop(0, "rgba(34, 211, 238, 0.4)");
      glow.addColorStop(1, "rgba(34, 211, 238, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 60, 0, TAU);
      ctx.fill();

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(now);
      ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 12]);
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, TAU);
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([]);

      if (s.pinch) {
        const pr = 30 + 8 * Math.sin(now * 14);
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 3;
        ctx.shadowColor = "#fbbf24";
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(p.x, p.y, pr, 0, TAU);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      const core = ctx.createRadialGradient(p.x - 6, p.y - 6, 0, p.x, p.y, 24);
      core.addColorStop(0, "#e7feff");
      core.addColorStop(0.45, "#22d3ee");
      core.addColorStop(1, "#0b6f87");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 24, 0, TAU);
      ctx.fill();
    }

    // Floaters
    ctx.font = '700 15px "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of s.floaters) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = f.color;
      ctx.shadowColor = f.color;
      ctx.shadowBlur = 12;
      ctx.fillText(f.text, f.x, f.y);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;

    // No hand hint
    if (
      s.controlSource === "webcam" &&
      s.started &&
      !s.gameOver &&
      !s.handDetected
    ) {
      ctx.fillStyle = "rgba(139, 155, 180, 0.9)";
      ctx.font = '600 17px "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.8)";
      ctx.shadowBlur = 10;
      ctx.fillText(
        "Hand not detected - raise your hand",
        s.W / 2,
        s.H / 2
      );
      ctx.shadowBlur = 0;
    }
  }, []);

  const loop = useCallback(
    (ts: number) => {
      const s = stateRef.current;
      if (!s.started) return;
      const dt = Math.min(0.05, (ts - s.lastTime) / 1000);
      s.lastTime = ts;

      if (!s.gameOver) {
        s.timeLeft -= dt;
        if (s.timeLeft <= 0) {
          s.timeLeft = 0;
          s.gameOver = true;
          if (elFinalRef.current) elFinalRef.current.textContent = String(s.score);
          showScreen("gameover-screen");
        }
      }

      update(dt);
      draw();
      updateHud();
      rafRef.current = requestAnimationFrame(loop);
    },
    [update, draw, updateHud, showScreen]
  );

  const resize = useCallback(() => {
    const wrap = gameWrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const s = stateRef.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    s.W = wrap.clientWidth;
    s.H = wrap.clientHeight;
    canvas.width = Math.round(s.W * dpr);
    canvas.height = Math.round(s.H * dpr);
    if (!s.started) {
      s.player.x = s.player.tx = s.W / 2;
      s.player.y = s.player.ty = s.H / 2;
    }
  }, []);

  const spawnInitialTargets = useCallback(() => {
    for (let i = 0; i < 6; i++) spawnTarget(false);
  }, [spawnTarget]);

  const startGame = useCallback(() => {
    hideScreen("start-screen");
    if (elAppRef.current) elAppRef.current.classList.remove("hidden");
    resize();
    spawnInitialTargets();
    const s = stateRef.current;
    s.started = true;
    s.gameOver = false;
    s.timeLeft = ROUND_TIME;
    s.lastTime = performance.now();
    updateHud();
    rafRef.current = requestAnimationFrame(loop);
    startCamera();
  }, [hideScreen, resize, spawnInitialTargets, updateHud, loop, startCamera]);

  const restart = useCallback(() => {
    const s = stateRef.current;
    s.score = 0;
    s.timeLeft = ROUND_TIME;
    s.targets = [];
    s.particles = [];
    s.floaters = [];
    s.waves = [];
    s.spawnTimer = 0;
    s.goldenTimer = 0;
    s.gameOver = false;
    hideScreen("gameover-screen");
    spawnInitialTargets();
    updateHud();
  }, [hideScreen, spawnInitialTargets, updateHud]);

  useEffect(() => {
    resize();
    window.addEventListener("resize", resize);

    initMediaPipe();

    return () => {
      window.removeEventListener("resize", resize);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [resize, initMediaPipe]);

  return (
    <>
      {/* Game Screen */}
      <div id="app" ref={elAppRef} className="hidden">
        <header className="hud">
          <div className="hud-group">
            <div className="logo">NEON GRAB</div>
            <div className="chip">
              <span className="chip-label">Score</span>
              <span id="score" ref={elScoreRef} className="chip-value">
                0
              </span>
            </div>
            <div className="chip">
              <span className="chip-label">Time</span>
              <span id="timer" ref={elTimerRef} className="chip-value">
                60
              </span>
            </div>
          </div>
          <div className="hud-group">
            <div className="chip">
              <span className="chip-label">Fingers</span>
              <span id="fingers" ref={elFingersRef} className="chip-value">
                --
              </span>
            </div>
            <div className="chip mode-0" id="modeChip" ref={elModeChipRef}>
              <span className="chip-label">Mode</span>
              <span id="modeName" ref={elModeRef} className="chip-value">
                Normal
              </span>
            </div>
          </div>
          <div className="hud-group">
            <div className="chip status warn" id="statusChip" ref={elStatusRef}>
              No hand detected
            </div>
            <div className="cam-preview">
              <video id="video" ref={videoRef} playsInline muted />
              <span className="cam-tag">Webcam</span>
            </div>
          </div>
        </header>
        <main id="game-wrap" ref={gameWrapRef}>
          <canvas id="game" ref={canvasRef} />
        </main>
        <footer className="help">
          <span>
            <b>Move</b> - move your hand to control the orb
          </span>
          <span>
            <b>Pinch</b> - thumb + index finger to collect
          </span>
          <span>
            <b>1-5 fingers</b> - switch game modes
          </span>
        </footer>
      </div>

      {/* Start Screen */}
      <div id="start-screen" className="screen" ref={elStartScreenRef}>
        <div className="card">
          <h1>NEON GRAB</h1>
          <p className="subtitle">
            A hand-gesture game powered by your webcam and MediaPipe
          </p>
          <div className="how-to">
            <h3>HOW TO PLAY</h3>
            <ul>
              <li>Allow webcam access when your browser asks.</li>
              <li>Move your hand to control the player.</li>
              <li>Pinch your thumb and index finger to perform the action.</li>
              <li>
                Change the number of fingers to activate different game modes.
              </li>
              <li>Collect targets to increase your score before time runs out.</li>
            </ul>
          </div>
          <div className="mode-legend">
            <div className="m">
              <b>0 fingers</b>Normal mode
            </div>
            <div className="m">
              <b>1 finger</b>Slow motion
            </div>
            <div className="m">
              <b>2 fingers</b>Double score
            </div>
            <div className="m">
              <b>3 fingers</b>Turbo speed
            </div>
            <div className="m">
              <b>4 fingers</b>Magnet mode
            </div>
            <div className="m">
              <b>5 fingers</b>Golden rush
            </div>
          </div>
          <button id="startBtn" onClick={startGame}>
            Start Game
          </button>
          <p className="hint">
            Works best in Chrome or Edge. A webcam is required for gesture
            control (mouse fallback is included).
          </p>
        </div>
      </div>

      {/* Game Over Screen */}
      <div id="gameover-screen" className="screen hidden" ref={elGameoverRef}>
        <div className="card">
          <h1>TIME&apos;S UP</h1>
          <p className="subtitle">Great job! Here is your final score.</p>
          <div className="big-score" id="finalScore" ref={elFinalRef}>
            0
          </div>
          <button id="restartBtn" onClick={restart}>
            Restart Game
          </button>
          <p className="hint">
            Pinch / click to collect targets and beat your score.
          </p>
        </div>
      </div>

      {/* Toast */}
      <div id="toast" className="hidden" ref={elToastRef} />
    </>
  );
}
