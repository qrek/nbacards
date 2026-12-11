/* Détection de carte (OpenCV.js en lazy), redressement de perspective, recadrage, compression. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Pt = { x: number; y: number };
export type Quad = [Pt, Pt, Pt, Pt]; // TL, TR, BR, BL (pixels du canvas analysé)

let cvPromise: Promise<any> | null = null;
export function loadCv(): Promise<any> {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise((resolve, reject) => {
    const w = window as any;
    // Attention : le module Emscripten est "thenable" ; le résoudre tel quel dans une Promise boucle à l'infini.
    const fin = (m: any) => {
      try {
        if (m && typeof m.then === "function" && !(m instanceof Promise)) delete m.then;
      } catch {}
      w.cv = m;
      resolve(m);
    };
    const done = () => {
      try {
        const cv = w.cv;
        if (cv instanceof Promise) cv.then(fin, reject);
        else if (cv?.Mat) fin(cv);
        else cv.onRuntimeInitialized = () => fin(cv);
      } catch (e) {
        reject(e);
      }
    };
    const s = document.createElement("script");
    s.src = "/opencv.js";
    s.async = true;
    s.onload = done;
    s.onerror = () => reject(new Error("OpenCV indisponible"));
    document.head.appendChild(s);
  });
  cvPromise.catch(() => (cvPromise = null));
  return cvPromise;
}

function order(pts: Pt[]): Quad {
  const c = { x: pts.reduce((a, p) => a + p.x, 0) / 4, y: pts.reduce((a, p) => a + p.y, 0) / 4 };
  const s = [...pts].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
  // s est dans le sens horaire (repère écran) ; on démarre au point le plus haut-gauche
  let i0 = 0;
  for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[i0].x + s[i0].y) i0 = i;
  return [s[i0], s[(i0 + 1) % 4], s[(i0 + 2) % 4], s[(i0 + 3) % 4]] as Quad;
}
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Cherche le rectangle de carte dans un canvas réduit. Renvoie aussi la netteté (variance du laplacien). */
export function detectQuad(cv: any, canvas: HTMLCanvasElement): { quad: Quad; sharp: number } | null {
  const src = cv.imread(canvas);
  const gray = new cv.Mat(), edges = new cv.Mat(), contours = new cv.MatVector(), hier = new cv.Mat();
  let best: Quad | null = null;
  let sharp = 0;
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const blur = new cv.Mat();
    cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
    cv.Canny(blur, edges, 40, 120);
    const k = cv.Mat.ones(3, 3, cv.CV_8U);
    cv.dilate(edges, edges, k);
    k.delete();
    blur.delete();
    cv.findContours(edges, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    const frame = canvas.width * canvas.height;
    let bestArea = frame * 0.1;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area > bestArea && area < frame * 0.95) {
        const approx = new cv.Mat();
        cv.approxPolyDP(c, approx, 0.03 * cv.arcLength(c, true), true);
        let pts: Pt[] | null = null;
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          pts = [0, 1, 2, 3].map((j) => ({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] }));
        } else {
          const r = cv.minAreaRect(c);
          if (r.size.width * r.size.height < area * 1.25) pts = cv.RotatedRect.points(r).map((p: Pt) => ({ x: p.x, y: p.y }));
        }
        approx.delete();
        if (pts) {
          const q = order(pts);
          const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
          const ratio = Math.min(w, h) / Math.max(w, h);
          if (ratio > 0.6 && ratio < 0.84) {
            best = q;
            bestArea = area;
          }
        }
      }
      c.delete();
    }
    if (best) {
      const xs = best.map((p) => p.x), ys = best.map((p) => p.y);
      const x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys));
      const rect = new cv.Rect(x, y, Math.min(canvas.width - x, Math.max(...xs) - x), Math.min(canvas.height - y, Math.max(...ys) - y));
      if (rect.width > 8 && rect.height > 8) {
        const roi = gray.roi(rect), lap = new cv.Mat(), mean = new cv.Mat(), sd = new cv.Mat();
        cv.Laplacian(roi, lap, cv.CV_64F);
        cv.meanStdDev(lap, mean, sd);
        sharp = sd.data64F[0] ** 2;
        roi.delete(); lap.delete(); mean.delete(); sd.delete();
      }
    }
  } finally {
    src.delete(); gray.delete(); edges.delete(); contours.delete(); hier.delete();
  }
  return best ? { quad: best, sharp } : null;
}

const OUT_LONG = 1200, OUT_SHORT = 857;

/** Redresse la carte (perspective) depuis l'image pleine résolution. quad en pixels de `full`. */
export function warpCard(cv: any, full: HTMLCanvasElement, quad: Quad): HTMLCanvasElement {
  const w = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2, h = (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2;
  const landscape = w > h;
  const W = landscape ? OUT_LONG : OUT_SHORT, H = landscape ? OUT_SHORT : OUT_LONG;
  const src = cv.imread(full), dst = new cv.Mat();
  const a = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p.x, p.y]));
  const b = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H]);
  const M = cv.getPerspectiveTransform(a, b);
  cv.warpPerspective(src, dst, M, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  const out = document.createElement("canvas");
  cv.imshow(out, dst);
  src.delete(); dst.delete(); a.delete(); b.delete(); M.delete();
  return out;
}

export function cropRect(full: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement, r: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  const scale = Math.min(1, OUT_LONG / Math.max(r.w, r.h));
  const out = document.createElement("canvas");
  out.width = Math.round(r.w * scale);
  out.height = Math.round(r.h * scale);
  out.getContext("2d")!.drawImage(full, r.x, r.y, r.w, r.h, 0, 0, out.width, out.height);
  return out;
}

export const toJpeg = (c: HTMLCanvasElement, q = 0.85) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", q));

export function thumbOf(c: HTMLCanvasElement, h = 200): string {
  const t = document.createElement("canvas");
  t.height = h;
  t.width = Math.round((c.width / c.height) * h);
  t.getContext("2d")!.drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL("image/jpeg", 0.6);
}

/** Signature 12x12 niveaux de gris pour éviter de rescanner la même carte. */
export function signature(c: HTMLCanvasElement): number[] {
  const t = document.createElement("canvas");
  t.width = t.height = 12;
  const g = t.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(c, 0, 0, 12, 12);
  const d = g.getImageData(0, 0, 12, 12).data;
  const out: number[] = [];
  for (let i = 0; i < d.length; i += 4) out.push((d[i] + d[i + 1] + d[i + 2]) / 3);
  return out;
}
export const sigDiff = (a: number[], b: number[]) => a.reduce((t, v, i) => t + Math.abs(v - b[i]), 0) / a.length;

let audio: AudioContext | null = null;
export function unlockAudio() {
  try {
    audio ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
  } catch {}
}
export function beep(freqs: number[], dur = 0.07) {
  if (!audio) return;
  try {
    freqs.forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain();
      o.frequency.value = f;
      o.connect(g);
      g.connect(audio!.destination);
      const t = audio!.currentTime + i * (dur + 0.03);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.start(t);
      o.stop(t + dur + 0.02);
    });
  } catch {}
}
/** Haptique : Vibration API (Android) ; sur iOS on clique un <input switch> caché (retour haptique Safari 18+). */
export function haptic(pattern: number | number[] = 15) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
    const n = Array.isArray(pattern) ? Math.ceil(pattern.length / 2) : 1;
    for (let i = 0; i < n; i++) setTimeout(() => document.getElementById("haptic-label")?.click(), i * 120);
  } catch {}
}
