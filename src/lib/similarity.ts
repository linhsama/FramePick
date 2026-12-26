import { DrivePhoto, SimilarityGroup } from '../types';

export interface PerceptualFeatures {
  dHash: string;
  dHashHi: number;
  dHashLo: number;
  aHashHi: number;
  aHashLo: number;
  colorHist: number[];
  localGrid: Uint8Array;
  localGridW: number;
  localGridH: number;
  localChroma: Int8Array;
  localChromaW: number;
  localChromaH: number;
  aspectRatio: number;
  sharpnessScore: number; // Objective Laplacian edge sharpness (1.0 - 10.0)
  exposureNote: string;
  focusNote: string;
  colorMood: string;
  orientation: 'Ảnh ngang' | 'Ảnh dọc' | 'Ảnh vuông';
  localTags: string[];
  width?: number;
  height?: number;
}

const LOCAL_GRID_LONG = 96;
const LOCAL_GRID_SHORT = 72;
const LOCAL_CHROMA_LONG = 24;
const LOCAL_CHROMA_SHORT = 18;
const LOCAL_TILE_SIZE = 8;
const LOCAL_SEARCH_RADIUS = 3;

function packBits32(bits: string): number {
  let val = 0;
  for (let i = 0; i < 32; i++) {
    val = (val << 1) | (bits[i] === '1' ? 1 : 0);
  }
  return val >>> 0;
}

function popcount32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function getTimeSlotLabel(captureMs: number): string | null {
  if (!captureMs) return null;
  const h = new Date(captureMs).getHours();
  if (h >= 5 && h < 11) return 'Buổi sáng';
  if (h >= 11 && h < 14) return 'Buổi trưa';
  if (h >= 14 && h < 17) return 'Buổi chiều';
  if (h >= 17 && h < 19) return 'Hoàng hôn';
  return 'Buổi tối';
}

export function formatShortTime(ms?: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatTimeRange(firstMs?: number, lastMs?: number): string {
  if (!firstMs) return '';
  const start = formatShortTime(firstMs);
  if (!lastMs || lastMs <= firstMs) return start;
  const end = formatShortTime(lastMs);
  return start === end ? start : `${start} → ${end}`;
}

/**
 * Computes compact perceptual features + local patch verification grids + objective technical quality metrics
 * 100% locally in the browser (ZERO Gemini API calls, ZERO billing required):
 * - 64-bit dHash (edge structure) + 64-bit aHash (luminance structure)
 * - 48-bin normalized RGB histogram
 * - 96x72 (or 72x96) grayscale luminance grid for per-tile ZNCC subject/text verification
 * - 24x18 (or 18x24) exposure-invariant chroma grid for color-change detection
 * - Laplacian edge variance sharpness score (1.0 - 10.0)
 * - Exposure, focus, color mood & orientation
 */
export async function computePhotoFeatures(
  fileId: string,
  token: string | null,
  metaWidth?: number,
  metaHeight?: number,
  captureMs?: number,
  localFile?: File
): Promise<PerceptualFeatures | null> {
  try {
    let blob: Blob;
    if (localFile) {
      blob = localFile;
    } else if (token) {
      const res = await fetch(
        `/api/drive/thumbnail?fileId=${encodeURIComponent(fileId)}&size=256`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) return null;
      blob = await res.blob();
    } else {
      return null;
    }

    const objectUrl = URL.createObjectURL(blob);

    try {
      const img = await loadImage(objectUrl);
      const natW = metaWidth || img.naturalWidth || 1;
      const natH = metaHeight || img.naturalHeight || 1;
      const ratio = natW / natH;
      const orientation: 'Ảnh ngang' | 'Ảnh dọc' | 'Ảnh vuông' =
        ratio > 1.12 ? 'Ảnh ngang' : ratio < 0.89 ? 'Ảnh dọc' : 'Ảnh vuông';

      // 1. Compute 9x8 grayscale dHash (64 bits)
      const hashCanvas = document.createElement('canvas');
      hashCanvas.width = 9;
      hashCanvas.height = 8;
      const hCtx = hashCanvas.getContext('2d', { willReadFrequently: true });
      if (!hCtx) return null;
      hCtx.drawImage(img, 0, 0, 9, 8);
      const hData = hCtx.getImageData(0, 0, 9, 8).data;

      let dHash = '';
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const i1 = (y * 9 + x) * 4;
          const i2 = (y * 9 + x + 1) * 4;
          const lum1 = hData[i1] * 0.299 + hData[i1 + 1] * 0.587 + hData[i1 + 2] * 0.114;
          const lum2 = hData[i2] * 0.299 + hData[i2 + 1] * 0.587 + hData[i2 + 2] * 0.114;
          dHash += lum1 > lum2 ? '1' : '0';
        }
      }

      // 2. Compute 8x8 grayscale aHash (64 bits structural brightness layout)
      const aCanvas = document.createElement('canvas');
      aCanvas.width = 8;
      aCanvas.height = 8;
      const aCtx = aCanvas.getContext('2d', { willReadFrequently: true });
      let aHash = dHash;
      if (aCtx) {
        aCtx.drawImage(img, 0, 0, 8, 8);
        const aData = aCtx.getImageData(0, 0, 8, 8).data;
        const lums = new Float32Array(64);
        let sum = 0;
        for (let i = 0; i < 64; i++) {
          const p = i * 4;
          const l = aData[p] * 0.299 + aData[p + 1] * 0.587 + aData[p + 2] * 0.114;
          lums[i] = l;
          sum += l;
        }
        const avg = sum / 64;
        let bits = '';
        for (let i = 0; i < 64; i++) {
          bits += lums[i] >= avg ? '1' : '0';
        }
        aHash = bits;
      }

      // 3. Compute 96x72 (landscape/square) or 72x96 (portrait) local luminance grid
      //    + 24x18 (or 18x24) exposure-invariant chroma grid (~7.7 KB total per photo)
      const isPortrait = ratio < 0.89;
      const localGridW = isPortrait ? LOCAL_GRID_SHORT : LOCAL_GRID_LONG;
      const localGridH = isPortrait ? LOCAL_GRID_LONG : LOCAL_GRID_SHORT;
      const localChromaW = isPortrait ? LOCAL_CHROMA_SHORT : LOCAL_CHROMA_LONG;
      const localChromaH = isPortrait ? LOCAL_CHROMA_LONG : LOCAL_CHROMA_SHORT;
      const localGrid = new Uint8Array(localGridW * localGridH);
      const localChroma = new Int8Array(localChromaW * localChromaH * 2);

      const gCanvas = document.createElement('canvas');
      gCanvas.width = localGridW;
      gCanvas.height = localGridH;
      const gCtx = gCanvas.getContext('2d', { willReadFrequently: true });
      if (gCtx) {
        gCtx.drawImage(img, 0, 0, localGridW, localGridH);
        const gData = gCtx.getImageData(0, 0, localGridW, localGridH).data;
        const gPixels = localGridW * localGridH;
        for (let i = 0, p = 0; p < gPixels; i += 4, p++) {
          localGrid[p] = Math.round(
            gData[i] * 0.299 + gData[i + 1] * 0.587 + gData[i + 2] * 0.114
          );
        }

        // Pool 4x4 luminance blocks into exposure-invariant chroma (R-G, B-G) / (R+G+B+48)
        for (let cy = 0; cy < localChromaH; cy++) {
          const y0 = cy * 4;
          for (let cx = 0; cx < localChromaW; cx++) {
            const x0 = cx * 4;
            let sr = 0;
            let sg = 0;
            let sb = 0;
            for (let dy = 0; dy < 4; dy++) {
              const row = (y0 + dy) * localGridW;
              for (let dx = 0; dx < 4; dx++) {
                const idx = (row + x0 + dx) * 4;
                sr += gData[idx];
                sg += gData[idx + 1];
                sb += gData[idx + 2];
              }
            }
            const r = sr / 16;
            const g = sg / 16;
            const b = sb / 16;
            const denom = r + g + b + 48;
            const outIdx = (cy * localChromaW + cx) * 2;
            localChroma[outIdx] = Math.max(-100, Math.min(100, Math.round(((r - g) / denom) * 127)));
            localChroma[outIdx + 1] = Math.max(
              -100,
              Math.min(100, Math.round(((b - g) / denom) * 127))
            );
          }
        }
      }

      // 4. Compute 128px analysis frame for sharpness (Laplacian), exposure, color mood, and histogram
      const aW = 128;
      const aH = Math.max(48, Math.min(128, Math.round(128 / Math.max(0.5, Math.min(2, ratio)))));
      const colCanvas = document.createElement('canvas');
      colCanvas.width = aW;
      colCanvas.height = aH;
      const cCtx = colCanvas.getContext('2d', { willReadFrequently: true });

      const hist = new Array<number>(48).fill(0);
      let sharpnessScore = 6.0;
      let exposureNote = 'Đủ sáng';
      let focusNote = 'Bình thường';
      let colorMood = 'Trung tính';

      if (cCtx) {
        cCtx.drawImage(img, 0, 0, aW, aH);
        const cData = cCtx.getImageData(0, 0, aW, aH).data;
        const pixels = aW * aH;
        const gray = new Float32Array(pixels);

        let sumLum = 0;
        let darkCount = 0;
        let brightCount = 0;
        let sumR = 0;
        let sumB = 0;
        let sumSat = 0;

        for (let i = 0, p = 0; i < cData.length; i += 4, p++) {
          const r = cData[i];
          const g = cData[i + 1];
          const b = cData[i + 2];
          hist[r >> 4] += 1 / pixels;
          hist[16 + (g >> 4)] += 1 / pixels;
          hist[32 + (b >> 4)] += 1 / pixels;

          const lum = r * 0.299 + g * 0.587 + b * 0.114;
          gray[p] = lum;
          sumLum += lum;
          if (lum < 22) darkCount++;
          if (lum > 238) brightCount++;
          sumR += r;
          sumB += b;
          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          sumSat += mx > 0 ? (mx - mn) / mx : 0;
        }

        // Laplacian variance for focus/sharpness (higher = sharper edges)
        let lapSum = 0;
        let lapSqSum = 0;
        let lapCount = 0;
        for (let y = 1; y < aH - 1; y++) {
          const row = y * aW;
          for (let x = 1; x < aW - 1; x++) {
            const idx = row + x;
            const lap =
              gray[idx - aW] +
              gray[idx + aW] +
              gray[idx - 1] +
              gray[idx + 1] -
              4 * gray[idx];
            lapSum += lap;
            lapSqSum += lap * lap;
            lapCount++;
          }
        }
        if (lapCount > 0) {
          const mean = lapSum / lapCount;
          const variance = Math.max(0, lapSqSum / lapCount - mean * mean);
          const rawScore = 1 + (Math.log10(variance + 1) - 1.1) * 4.2;
          sharpnessScore = Math.round(Math.max(1, Math.min(10, rawScore)) * 10) / 10;
        }

        focusNote =
          sharpnessScore >= 7.5
            ? 'Nét rõ'
            : sharpnessScore >= 5.2
              ? 'Khá nét'
              : sharpnessScore >= 3.8
                ? 'Hơi mềm'
                : 'Mờ / Rung';

        const meanLum = sumLum / pixels;
        const darkRatio = darkCount / pixels;
        const brightRatio = brightCount / pixels;
        if (brightRatio > 0.22 || meanLum > 205) {
          exposureNote = 'Cháy sáng';
        } else if (darkRatio > 0.45 || meanLum < 52) {
          exposureNote = 'Thiếu sáng';
        } else if (darkRatio > 0.22 && brightRatio > 0.1) {
          exposureNote = 'Tương phản cao';
        } else {
          exposureNote = 'Đủ sáng';
        }

        const avgSat = sumSat / pixels;
        const warmth = (sumR - sumB) / pixels;
        if (avgSat < 0.08) {
          colorMood = 'Đen trắng';
        } else if (warmth > 18) {
          colorMood = 'Tông ấm';
        } else if (warmth < -14) {
          colorMood = 'Tông lạnh';
        } else {
          colorMood = 'Tự nhiên';
        }
      }

      // Normalize histogram vector for cosine similarity
      let norm = 0;
      for (let i = 0; i < 48; i++) norm += hist[i] * hist[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < 48; i++) hist[i] /= norm;

      const localTags: string[] = [orientation, exposureNote];
      if (sharpnessScore >= 7.5) localTags.push('Nét rõ');
      else if (sharpnessScore < 4.0) localTags.push('Hơi mờ');
      if (colorMood === 'Đen trắng' || colorMood === 'Tông ấm' || colorMood === 'Tông lạnh') {
        localTags.push(colorMood);
      }
      const timeSlot = captureMs ? getTimeSlotLabel(captureMs) : null;
      if (timeSlot) localTags.push(timeSlot);

      return {
        dHash,
        dHashHi: packBits32(dHash.slice(0, 32)),
        dHashLo: packBits32(dHash.slice(32, 64)),
        aHashHi: packBits32(aHash.slice(0, 32)),
        aHashLo: packBits32(aHash.slice(32, 64)),
        colorHist: hist,
        localGrid,
        localGridW,
        localGridH,
        localChroma,
        localChromaW,
        localChromaH,
        aspectRatio: ratio,
        sharpnessScore,
        exposureNote,
        focusNote,
        colorMood,
        orientation,
        localTags: Array.from(new Set(localTags)),
        width: natW,
        height: natH,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

/**
 * Fetches a 448px JPEG dataUrl on-demand right before sending a batch to Gemini Vision.
 */
export async function fetchAiThumbnailDataUrl(
  fileId: string,
  token: string | null,
  maxDim = 448,
  localFile?: File
): Promise<string | null> {
  try {
    let blob: Blob;
    if (localFile) {
      blob = localFile;
    } else if (token) {
      const res = await fetch(
        `/api/drive/thumbnail?fileId=${encodeURIComponent(fileId)}&size=${maxDim}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) return null;
      blob = await res.blob();
    } else {
      return null;
    }
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await loadImage(objectUrl);
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const outW = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
      const outH = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, outW, outH);
      return canvas.toDataURL('image/jpeg', 0.78);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('blob:') && !src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function dHashSimilarity(a: DrivePhoto, b: DrivePhoto): number {
  if (
    a.dHashHi !== undefined &&
    a.dHashLo !== undefined &&
    b.dHashHi !== undefined &&
    b.dHashLo !== undefined
  ) {
    const dist = popcount32(a.dHashHi ^ b.dHashHi) + popcount32(a.dHashLo ^ b.dHashLo);
    return Math.max(0, 1 - dist / 64);
  }
  if (!a.dHash || !b.dHash) return 0;
  let dist = 0;
  for (let i = 0; i < 64; i++) {
    if (a.dHash[i] !== b.dHash[i]) dist++;
  }
  return Math.max(0, 1 - dist / 64);
}

function aHashSimilarity(a: DrivePhoto, b: DrivePhoto): number | null {
  if (
    a.aHashHi !== undefined &&
    a.aHashLo !== undefined &&
    b.aHashHi !== undefined &&
    b.aHashLo !== undefined
  ) {
    const dist = popcount32(a.aHashHi ^ b.aHashHi) + popcount32(a.aHashLo ^ b.aHashLo);
    return Math.max(0, 1 - dist / 64);
  }
  return null;
}

function colorCosineSim(a: DrivePhoto, b: DrivePhoto): number | null {
  if (!a.colorHist || !b.colorHist) return null;
  let dot = 0;
  for (let i = 0; i < 48; i++) dot += a.colorHist[i] * b.colorHist[i];
  return dot;
}

const normGrayCache = new WeakMap<Uint8Array, Float32Array>();

function getNormalizedGray(grid: Uint8Array): Float32Array {
  const cached = normGrayCache.get(grid);
  if (cached) return cached;
  const n = grid.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += grid[i];
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = grid[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / n) || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (grid[i] - mean) / std;
  normGrayCache.set(grid, out);
  return out;
}

function computeTileZNCC(
  ag: Float32Array,
  bg: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  dx: number,
  dy: number
): { zncc: number; stdA: number; stdB: number } | null {
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let cnt = 0;
  const yEnd = y0 + LOCAL_TILE_SIZE;
  const xEnd = x0 + LOCAL_TILE_SIZE;
  for (let y = y0; y < yEnd; y++) {
    const by = y + dy;
    if (by < 0 || by >= h) continue;
    const ra = y * w;
    const rb = by * w;
    for (let x = x0; x < xEnd; x++) {
      const bx = x + dx;
      if (bx < 0 || bx >= w) continue;
      const va = ag[ra + x];
      const vb = bg[rb + bx];
      sa += va;
      sb += vb;
      saa += va * va;
      sbb += vb * vb;
      sab += va * vb;
      cnt++;
    }
  }
  if (cnt < 44) return null;
  const va = saa - (sa * sa) / cnt;
  const vb = sbb - (sb * sb) / cnt;
  const cov = sab - (sa * sb) / cnt;
  return {
    zncc: va > 1e-4 && vb > 1e-4 ? cov / Math.sqrt(va * vb) : 1,
    stdA: Math.sqrt(Math.max(0, va / cnt)),
    stdB: Math.sqrt(Math.max(0, vb / cnt)),
  };
}

function computeChromaDiff(a: DrivePhoto, b: DrivePhoto): { mean: number; top10: number } | null {
  if (
    !a.localChroma ||
    !b.localChroma ||
    !a.localChromaW ||
    !a.localChromaH ||
    a.localChromaW !== b.localChromaW ||
    a.localChromaH !== b.localChromaH
  ) {
    return null;
  }
  const cw = a.localChromaW;
  const ch = a.localChromaH;
  const ca = a.localChroma;
  const cb = b.localChroma;
  const diffs: number[] = [];
  let sum = 0;

  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const ai = (y * cw + x) * 2;
      let best = 999;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const bi = ((y + dy) * cw + (x + dx)) * 2;
          const dr = ca[ai] - cb[bi];
          const db = ca[ai + 1] - cb[bi + 1];
          const d = Math.hypot(dr, db) / 127;
          if (d < best) best = d;
        }
      }
      diffs.push(best);
      sum += best;
    }
  }
  if (diffs.length === 0) return { mean: 0, top10: 0 };
  diffs.sort((x, y) => y - x);
  const k = Math.min(10, diffs.length);
  let topSum = 0;
  for (let i = 0; i < k; i++) topSum += diffs[i];
  return { mean: sum / diffs.length, top10: topSum / k };
}

export interface LocalPatchVerification {
  available: boolean;
  isDuplicate: boolean;
  isStrictFarDuplicate: boolean;
  mean: number;
  p10: number;
  w5: number;
  w3: number;
  bad65: number;
  bad72: number;
  pctBad72: number;
  texturedCount: number;
  chromaMean: number;
  chromaTop10: number;
  patchSim: number;
  subjectMatch: boolean;
  settingMatch: boolean;
  contentMatch: boolean;
  subjectScore: number;
  settingScore: number;
  contentScore: number;
  axisReasons: string[];
}

/**
 * Verifies whether two photos genuinely show the SAME frame/subject/content rather than
 * two distinct event photos sharing an identical tripod stage, backdrop, lighting, and watermark.
 *
 * Strategy (3 axes):
 * 1. Bối cảnh (setting): orientation, aspect ratio compatibility, and outer/background tiles.
 * 2. Chủ thể (subject): center-region tile ZNCC where primary people/subjects appear.
 * 3. Nội dung (content): high-detail/side tiles (text, LED portraits, nameplates, objects)
 *    plus exposure-invariant 24x18 chroma differences for hue shifts or outfit color swaps.
 */
export function verifyLocalPatchMatch(
  a: DrivePhoto,
  b: DrivePhoto,
  sensitivity: 'strict' | 'balanced' | 'relaxed' = 'balanced'
): LocalPatchVerification | null {
  if (
    !a.localGrid ||
    !b.localGrid ||
    !a.localGridW ||
    !a.localGridH ||
    a.localGridW !== b.localGridW ||
    a.localGridH !== b.localGridH
  ) {
    return null;
  }

  if (a.aspectRatio && b.aspectRatio && Math.abs(a.aspectRatio - b.aspectRatio) > 0.14) {
    return {
      available: true,
      isDuplicate: false,
      isStrictFarDuplicate: false,
      mean: 0,
      p10: 0,
      w5: 0,
      w3: 0,
      bad65: 99,
      bad72: 99,
      pctBad72: 1,
      texturedCount: 0,
      chromaMean: 1,
      chromaTop10: 1,
      patchSim: 0,
      subjectMatch: false,
      settingMatch: false,
      contentMatch: false,
      subjectScore: 0,
      settingScore: 0,
      contentScore: 0,
      axisReasons: ['Khác bối cảnh / tỷ lệ khung'],
    };
  }

  const w = a.localGridW;
  const h = a.localGridH;
  const ag = getNormalizedGray(a.localGrid);
  const bg = getNormalizedGray(b.localGrid);

  // Step 1: fast global shift estimate (tolerates slight tripod/handheld shake)
  let gdx = 0;
  let gdy = 0;
  let bestG = Infinity;
  for (let dy = -LOCAL_SEARCH_RADIUS; dy <= LOCAL_SEARCH_RADIUS; dy++) {
    for (let dx = -LOCAL_SEARCH_RADIUS; dx <= LOCAL_SEARCH_RADIUS; dx++) {
      let s = 0;
      let c = 0;
      for (let y = 4; y < h - 4; y += 3) {
        const ra = y * w;
        const rb = (y + dy) * w;
        for (let x = 4; x < w - 4; x += 3) {
          const d = ag[ra + x] - bg[rb + x + dx];
          s += d * d;
          c++;
        }
      }
      const mse = s / c;
      if (mse < bestG) {
        bestG = mse;
        gdx = dx;
        gdy = dy;
      }
    }
  }

  // Step 2: per-tile local-best ZNCC on interior textured tiles (skips outer border ring affected by mild crop)
  const cols = Math.floor(w / LOCAL_TILE_SIZE);
  const rows = Math.floor(h / LOCAL_TILE_SIZE);
  const scores: number[] = [];
  const centerScores: number[] = [];
  const outerScores: number[] = [];
  const sideScores: number[] = [];

  for (let ty = 1; ty < rows - 1; ty++) {
    const y0 = ty * LOCAL_TILE_SIZE;
    const ny = (ty + 0.5) / rows;
    for (let tx = 1; tx < cols - 1; tx++) {
      const x0 = tx * LOCAL_TILE_SIZE;
      const nx = (tx + 0.5) / cols;
      const center = computeTileZNCC(ag, bg, w, h, x0, y0, gdx, gdy);
      if (!center || (center.stdA < 0.14 && center.stdB < 0.14)) continue;

      let best = center.zncc;
      if (best < 0.9) {
        for (let oy = -LOCAL_SEARCH_RADIUS; oy <= LOCAL_SEARCH_RADIUS; oy++) {
          for (let ox = -LOCAL_SEARCH_RADIUS; ox <= LOCAL_SEARCH_RADIUS; ox++) {
            if (ox === 0 && oy === 0) continue;
            const r = computeTileZNCC(ag, bg, w, h, x0, y0, gdx + ox, gdy + oy);
            if (r && r.zncc > best) best = r.zncc;
          }
        }
      }
      scores.push(best);
      const isCenter = nx >= 0.28 && nx <= 0.72 && ny >= 0.2 && ny <= 0.85;
      if (isCenter) {
        centerScores.push(best);
      } else {
        outerScores.push(best);
        if (nx < 0.36 || nx > 0.64) {
          sideScores.push(best);
        }
      }
    }
  }

  const chroma = computeChromaDiff(a, b);
  const chromaMean = chroma?.mean ?? 0;
  const chromaTop10 = chroma?.top10 ?? 0;
  const texturedCount = scores.length;

  // Fallback for ultra-minimal flat scenes (e.g. blank wall/sky with < 8 textured interior tiles)
  if (texturedCount < 8) {
    const globalSim = Math.max(0, 1 - bestG / 2);
    const flatLimit = sensitivity === 'strict' ? 0.05 : sensitivity === 'relaxed' ? 0.12 : 0.08;
    const chromaOk = chromaTop10 <= 0.16 && chromaMean <= 0.06;
    const isFlatDup = bestG <= flatLimit && chromaOk;
    const axisReasons: string[] = [];
    if (bestG > flatLimit) axisReasons.push('Khác bối cảnh');
    if (!chromaOk) axisReasons.push('Khác màu/nội dung');
    return {
      available: true,
      isDuplicate: isFlatDup,
      isStrictFarDuplicate: bestG <= 0.04 && chromaTop10 <= 0.12 && chromaMean <= 0.04,
      mean: globalSim,
      p10: globalSim,
      w5: globalSim,
      w3: globalSim,
      bad65: isFlatDup ? 0 : 5,
      bad72: isFlatDup ? 0 : 5,
      pctBad72: isFlatDup ? 0 : 1,
      texturedCount,
      chromaMean,
      chromaTop10,
      patchSim: globalSim,
      subjectMatch: isFlatDup,
      settingMatch: bestG <= flatLimit,
      contentMatch: chromaOk,
      subjectScore: globalSim,
      settingScore: globalSim,
      contentScore: Math.max(0, 1 - chromaTop10 * 2),
      axisReasons,
    };
  }

  scores.sort((x, y) => x - y);
  let sum = 0;
  let bad65 = 0;
  let bad72 = 0;
  for (let i = 0; i < texturedCount; i++) {
    const v = scores[i];
    sum += v;
    if (v < 0.65) bad65++;
    if (v < 0.72) bad72++;
  }
  const mean = sum / texturedCount;
  const p10 = scores[Math.floor(texturedCount * 0.1)];
  const w5Count = Math.min(5, texturedCount);
  const w3Count = Math.min(3, texturedCount);
  let w5Sum = 0;
  let w3Sum = 0;
  for (let i = 0; i < w5Count; i++) {
    w5Sum += scores[i];
    if (i < w3Count) w3Sum += scores[i];
  }
  const w5 = w5Sum / w5Count;
  const w3 = w3Sum / w3Count;
  const pctBad72 = bad72 / texturedCount;

  // Per-axis scoring (chủ thể / bối cảnh / nội dung)
  const regionWorstMean = (arr: number[], k = 3): number => {
    if (arr.length === 0) return mean;
    const copy = [...arr].sort((x, y) => x - y);
    const take = Math.min(k, copy.length);
    let s = 0;
    for (let i = 0; i < take; i++) s += copy[i];
    return s / take;
  };
  const centerWorst = regionWorstMean(centerScores, 3);
  const outerWorst = regionWorstMean(outerScores, 3);
  const sideWorst = regionWorstMean(sideScores, 3);
  const chromaFactor = Math.max(0, 1 - Math.max(0, chromaTop10 - 0.1) * 3.0);

  const subjectScore = Math.max(0, Math.min(1, centerWorst * Math.min(1, chromaFactor + 0.1)));
  const settingScore = Math.max(0, Math.min(1, outerWorst));
  const contentScore = Math.max(0, Math.min(1, Math.min(sideWorst, w5) * chromaFactor));

  const limits =
    sensitivity === 'strict'
      ? {
          mean: 0.9,
          p10: 0.79,
          w5: 0.7,
          w3: 0.64,
          bad65: 1,
          pctBad72: 0.045,
          bad72: 3,
          chromaTop10: 0.16,
          chromaMean: 0.06,
        }
      : sensitivity === 'relaxed'
        ? {
            mean: 0.8,
            p10: 0.66,
            w5: 0.55,
            w3: 0.48,
            bad65: 4,
            pctBad72: 0.14,
            bad72: 8,
            chromaTop10: 0.24,
            chromaMean: 0.1,
          }
        : {
            mean: 0.86,
            p10: 0.74,
            w5: 0.64,
            w3: 0.58,
            bad65: 2,
            pctBad72: 0.08,
            bad72: 5,
            chromaTop10: 0.2,
            chromaMean: 0.08,
          };

  const chromaOk = chromaTop10 <= limits.chromaTop10 && chromaMean <= limits.chromaMean;
  const subjectMatch =
    centerScores.filter((v) => v < 0.72).length <= (sensitivity === 'relaxed' ? 2 : 1) &&
    centerWorst >= limits.w5 &&
    chromaOk;
  const settingMatch =
    outerScores.filter((v) => v < 0.72).length <= (sensitivity === 'relaxed' ? 3 : 2) &&
    outerWorst >= limits.w5;
  const contentMatch =
    sideScores.filter((v) => v < 0.72).length <= (sensitivity === 'relaxed' ? 3 : 2) &&
    w5 >= limits.w5 &&
    w3 >= limits.w3 &&
    chromaOk;

  const isDuplicate =
    mean >= limits.mean &&
    p10 >= limits.p10 &&
    w5 >= limits.w5 &&
    w3 >= limits.w3 &&
    bad65 <= limits.bad65 &&
    pctBad72 <= limits.pctBad72 &&
    bad72 <= limits.bad72 &&
    chromaOk;

  const isStrictFarDuplicate =
    isDuplicate &&
    mean >= Math.max(0.88, limits.mean + 0.03) &&
    p10 >= Math.max(0.75, limits.p10 + 0.03) &&
    w5 >= Math.max(0.66, limits.w5 + 0.04) &&
    bad65 <= Math.min(2, limits.bad65) &&
    pctBad72 <= Math.min(0.06, limits.pctBad72) &&
    chromaTop10 <= Math.min(0.18, limits.chromaTop10) &&
    chromaMean <= Math.min(0.07, limits.chromaMean);

  const axisReasons: string[] = [];
  if (!subjectMatch) axisReasons.push('Khác chủ thể');
  if (!settingMatch) axisReasons.push('Khác bối cảnh');
  if (!contentMatch) axisReasons.push('Khác nội dung / chi tiết');

  const patchSim = Math.max(0, Math.min(1, mean * 0.45 + p10 * 0.3 + w5 * 0.25));

  return {
    available: true,
    isDuplicate,
    isStrictFarDuplicate,
    mean,
    p10,
    w5,
    w3,
    bad65,
    bad72,
    pctBad72,
    texturedCount,
    chromaMean,
    chromaTop10,
    patchSim,
    subjectMatch,
    settingMatch,
    contentMatch,
    subjectScore,
    settingScore,
    contentScore,
    axisReasons,
  };
}

/**
 * Multi-signal visual similarity (0 - 100%) blending global hash layout
 * with localized patch ZNCC + exposure-invariant chroma penalties so distinct
 * same-backdrop event photos never display misleading 95%+ scores.
 */
export function computeVisualSimilarity(a: DrivePhoto, b: DrivePhoto): number {
  return Math.round(computePairDetails(a, b).sim);
}

export function computePairDetails(
  a: DrivePhoto,
  b: DrivePhoto
): { sim: number; dSim: number; cSim: number; patch?: LocalPatchVerification | null } {
  if (!a.dHash || !b.dHash) return { sim: 0, dSim: 0, cSim: 0, patch: null };
  const dSim = dHashSimilarity(a, b);
  const aSim = aHashSimilarity(a, b);
  const cSim = colorCosineSim(a, b) ?? dSim;
  const globalSim =
    aSim !== null ? dSim * 0.48 + aSim * 0.24 + cSim * 0.28 : dSim * 0.65 + cSim * 0.35;

  const patch = verifyLocalPatchMatch(a, b);
  if (!patch) {
    return { sim: Math.max(0, Math.min(100, globalSim * 100)), dSim, cSim, patch: null };
  }

  const hashBase = aSim !== null ? dSim * 0.6 + aSim * 0.4 : dSim;
  const chromaPenalty = Math.max(0, patch.chromaTop10 - 0.14) * 1.8;
  // Pull non-duplicate pairs with differing local subject/text patches clearly downward
  const mismatchPenalty = patch.isDuplicate
    ? 0
    : Math.min(0.28, Math.max(0, 0.72 - patch.w5) * 0.75 + patch.pctBad72 * 0.45);
  const blended = patch.patchSim * 0.72 + hashBase * 0.28 - chromaPenalty - mismatchPenalty;
  const sim = Math.max(0, Math.min(100, blended * 100));
  return { sim, dSim, cSim, patch };
}

/**
 * Anchor-verified chronological duplicate grouping (NO blind transitive chaining & NO blind burst forcing!):
 * Every photo added to a group MUST directly pass BOTH:
 * 1. Coarse orientation/aspect/hash check (fast O(1) prefilter, exposure-tolerant)
 * 2. Local 96x72 (or 72x96) tile ZNCC + 24x18 chroma verification against the group's anchor photo,
 *    guaranteeing distinct people, portraits, or nameplates on identical tripod stages stay separate.
 */
export function clusterSimilarPhotos(
  photos: DrivePhoto[],
  similarityThreshold = 84,
  burstWindowSec = 45
): { groups: SimilarityGroup[]; ungroupedIds: string[] } {
  const sensitivity: 'strict' | 'balanced' | 'relaxed' =
    similarityThreshold >= 88 ? 'strict' : similarityThreshold <= 80 ? 'relaxed' : 'balanced';

  const sorted = photos
    .filter((p) => p.dHashHi !== undefined && p.dHashLo !== undefined)
    .sort((a, b) => {
      const tDiff = (a.captureMs || 0) - (b.captureMs || 0);
      if (tDiff !== 0) return tDiff;
      return a.name.localeCompare(b.name);
    });

  const MAX_GROUP_SIZE = 20;
  const burstWindowMs = burstWindowSec * 1000;
  const farMinSim = Math.max(78, similarityThreshold + 2);
  const hashGate = sensitivity === 'strict' ? 0.76 : sensitivity === 'relaxed' ? 0.66 : 0.72;

  interface Bucket {
    anchor: DrivePhoto;
    members: DrivePhoto[];
    sims: number[];
  }

  const buckets: Bucket[] = [];
  const hashedIds = new Set<string>(sorted.map((p) => p.id));

  for (const photo of sorted) {
    let bestBucket: Bucket | null = null;
    let bestSim = 0;

    // Compare against recent open buckets (strictly against the bucket's anchor photo!)
    for (let bi = buckets.length - 1; bi >= 0; bi--) {
      const bucket = buckets[bi];
      if (bucket.members.length >= MAX_GROUP_SIZE) continue;
      const anchor = bucket.anchor;

      // Stage 1: fast O(1) prefilter (orientation, aspect ratio, coarse dHash/aHash)
      // Note: intentionally does NOT gate on raw RGB colorHist so dark/bright burst pairs still reach Stage 2
      if (
        photo.localGridW &&
        anchor.localGridW &&
        (photo.localGridW !== anchor.localGridW || photo.localGridH !== anchor.localGridH)
      ) {
        continue;
      }
      if (
        photo.aspectRatio &&
        anchor.aspectRatio &&
        Math.abs(photo.aspectRatio - anchor.aspectRatio) > 0.14
      ) {
        continue;
      }

      const dSim = dHashSimilarity(photo, anchor);
      if (dSim < hashGate) continue;
      const aSim = aHashSimilarity(photo, anchor);
      if (aSim !== null && aSim < hashGate) continue;

      const timeDiffAnchor =
        photo.captureMs > 0 && anchor.captureMs > 0
          ? Math.abs(photo.captureMs - anchor.captureMs)
          : Infinity;

      // Stage 2: mandatory local patch + exposure-invariant chroma verification
      const patch = verifyLocalPatchMatch(photo, anchor, sensitivity);

      let matched = false;
      let pairSim = 0;

      if (patch) {
        if (timeDiffAnchor <= burstWindowMs) {
          matched = patch.isDuplicate;
        } else {
          // Allow true near-identical duplicates even without timestamps or when saved far apart
          matched = patch.isStrictFarDuplicate;
        }
        if (matched) {
          const hashBase = aSim !== null ? dSim * 0.6 + aSim * 0.4 : dSim;
          const chromaPenalty = Math.max(0, patch.chromaTop10 - 0.14) * 1.8;
          pairSim = Math.max(0, Math.min(100, (patch.patchSim * 0.72 + hashBase * 0.28 - chromaPenalty) * 100));
          if (timeDiffAnchor > burstWindowMs && pairSim < farMinSim) {
            matched = false;
          }
        }
      } else {
        // Conservative fallback only when local grid data is unavailable
        const cSim = colorCosineSim(photo, anchor) ?? 0;
        pairSim = ((aSim !== null ? dSim * 0.48 + aSim * 0.24 + cSim * 0.28 : dSim * 0.65 + cSim * 0.35)) * 100;
        matched = dSim >= 0.9 && (aSim ?? 1) >= 0.92 && cSim >= 0.92 && pairSim >= 90;
      }

      if (matched && pairSim > bestSim) {
        bestSim = pairSim;
        bestBucket = bucket;
      }

      // Stop scanning far-old buckets once well beyond burst window & queue is deep
      if (
        photo.captureMs > 0 &&
        anchor.captureMs > 0 &&
        photo.captureMs - anchor.captureMs > Math.max(burstWindowMs * 4, 180000) &&
        buckets.length - bi > 30
      ) {
        break;
      }
    }

    if (bestBucket) {
      bestBucket.members.push(photo);
      bestBucket.sims.push(Math.round(bestSim));
    } else {
      buckets.push({ anchor: photo, members: [photo], sims: [] });
    }
  }

  const groups: SimilarityGroup[] = [];
  const ungroupedIds: string[] = [];

  for (const p of photos) {
    if (!hashedIds.has(p.id)) ungroupedIds.push(p.id);
  }

  let groupIndex = 1;
  for (const bucket of buckets) {
    if (bucket.members.length < 2) {
      ungroupedIds.push(bucket.members[0].id);
      continue;
    }

    const bestPhoto = pickBestPhotoInGroup(bucket.members) || bucket.members[0];
    const simsToBest: number[] = [];
    for (const m of bucket.members) {
      if (m.id === bestPhoto.id) continue;
      simsToBest.push(computeVisualSimilarity(m, bestPhoto));
    }

    const avgSim =
      simsToBest.length > 0
        ? Math.round(simsToBest.reduce((s, v) => s + v, 0) / simsToBest.length)
        : undefined;
    const maxSim = simsToBest.length > 0 ? Math.max(...simsToBest) : undefined;

    const firstMs = bucket.members[0].captureMs || 0;
    const lastMs = bucket.members[bucket.members.length - 1].captureMs || firstMs;
    const rangeText = formatTimeRange(firstMs, lastMs);

    groups.push({
      id: `group-${groupIndex}`,
      title: `Nhóm #${groupIndex}${rangeText ? ` · ${rangeText}` : ''}`,
      summary: `${bucket.members.length} ảnh trùng góc & chủ thể`,
      photoIds: bucket.members.map((m) => m.id),
      source: 'local',
      avgSimilarity: avgSim,
      maxSimilarity: maxSim,
      anchorPhotoId: bestPhoto.id,
      firstCaptureMs: firstMs,
      lastCaptureMs: lastMs,
    });
    groupIndex++;
  }

  // Chronological order by default so the photoshoot timeline stays accurate
  groups.sort((a, b) => (a.firstCaptureMs || 0) - (b.firstCaptureMs || 0));
  return { groups, ungroupedIds };
}

export function computeBurstQualityScore(photo: DrivePhoto, maxGroupBytes: number): number {
  const sharpness = photo.sharpnessScore ?? 5.0;
  let exposureAdj = 0;
  if (photo.exposureNote === 'Đủ sáng') exposureAdj = 0.8;
  else if (photo.exposureNote === 'Tương phản cao') exposureAdj = 0.1;
  else if (photo.exposureNote === 'Thiếu sáng') exposureAdj = -0.9;
  else if (photo.exposureNote === 'Cháy sáng') exposureAdj = -1.4;

  const sizeAdj =
    maxGroupBytes > 0 && photo.size > 0 ? Math.min(0.5, (photo.size / maxGroupBytes) * 0.5) : 0;

  return sharpness + exposureAdj + sizeAdj;
}

/**
 * Picks the single best OK photo inside a continuous burst group.
 */
export function pickBestPhotoInGroup(groupPhotos: DrivePhoto[]): DrivePhoto | undefined {
  if (groupPhotos.length === 0) return undefined;
  const aiBest = groupPhotos.find((p) => p.aiAnalyzed && p.recommendedRole === 'best');
  if (aiBest) return aiBest;

  let maxBytes = 0;
  for (const p of groupPhotos) {
    if (p.size > maxBytes) maxBytes = p.size;
  }

  let best = groupPhotos[0];
  let bestScore = computeBurstQualityScore(best, maxBytes);
  for (let i = 1; i < groupPhotos.length; i++) {
    const score = computeBurstQualityScore(groupPhotos[i], maxBytes);
    if (score > bestScore) {
      bestScore = score;
      best = groupPhotos[i];
    }
  }
  return best;
}

/**
 * Generates session labels by splitting photos separated by >= gapMinutes (default 20 min).
 */
export function assignSessionLabels(photos: DrivePhoto[], gapMinutes = 20): Map<string, string> {
  const sorted = [...photos].sort((a, b) => a.captureMs - b.captureMs || a.name.localeCompare(b.name));
  const labels = new Map<string, string>();
  const gapMs = gapMinutes * 60 * 1000;
  let sessionIdx = 1;
  let lastMs = 0;

  for (const p of sorted) {
    if (!p.captureMs) {
      labels.set(p.id, 'Chua_Ro_Thoi_Gian');
      continue;
    }
    if (lastMs === 0) {
      lastMs = p.captureMs;
    } else if (p.captureMs - lastMs > gapMs) {
      sessionIdx++;
      lastMs = p.captureMs;
    } else {
      lastMs = p.captureMs;
    }
    const d = new Date(p.captureMs);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    labels.set(p.id, `Buoi_${String(sessionIdx).padStart(2, '0')}_${hh}h${mm}`);
  }
  return labels;
}

export function getThumbnailSrc(photo: DrivePhoto, token: string | null): string | null {
  if (photo.localPreviewUrl) {
    return photo.localPreviewUrl;
  }
  if (photo.thumbnailLink) {
    return photo.thumbnailLink.replace(/=s\d+(-[a-zA-Z0-9]+)?$/, '=s480');
  }
  if (token) {
    return `/api/drive/thumbnail?fileId=${encodeURIComponent(photo.id)}&size=480&token=${encodeURIComponent(token)}`;
  }
  return null;
}
