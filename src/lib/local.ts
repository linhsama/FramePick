import { DriveFolderInfo, DriveMediaMetadata, DrivePhoto } from '../types';

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const SKIP_FOLDER_PREFIXES = [
  '01_anh_dep_giu_lai',
  '02_anh_trung_lap',
  '03_anh_mo_can_xem',
  'framepick_',
];

export function isSupportedImageFile(file: File): boolean {
  const name = file.name || '';
  if (!name || name.startsWith('._') || name === '.DS_Store' || name.toLowerCase() === 'thumbs.db') {
    return false;
  }
  if (file.type && file.type.startsWith('image/')) {
    return !file.type.includes('svg');
  }
  return IMAGE_EXT_REGEX.test(name);
}

function formatCaptureLabel(ms: number): string {
  if (!ms) return 'Không rõ thời gian';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function parseExifDateTime(str: string): number | null {
  // Format: "YYYY:MM:DD HH:MM:SS"
  const m = str.trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6])
  );
  const ms = dt.getTime();
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Lightweight, dependency-free JPEG EXIF header reader (reads only first 64KB).
 * Extracts DateTimeOriginal, Make, Model, and basic exposure stats when present.
 */
export async function readBasicJpegExif(file: File): Promise<{
  captureMs?: number;
  metadata?: DriveMediaMetadata;
}> {
  const isJpeg =
    file.type === 'image/jpeg' || file.type === 'image/jpg' || /\.jpe?g$/i.test(file.name);
  if (!isJpeg) return {};

  try {
    const slice = file.slice(0, 65536);
    const buffer = await slice.arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return {};

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffda || marker === 0xffd9) break; // SOS / EOI
      const segLen = view.getUint16(offset, false);
      if (segLen < 2 || offset + segLen > view.byteLength) break;

      if (marker === 0xffe1 && offset + 8 < view.byteLength) {
        const exifHeader = readAscii(view, offset + 2, 6);
        if (exifHeader === 'Exif') {
          const tiffStart = offset + 8;
          if (tiffStart + 8 > view.byteLength) break;
          const little = view.getUint16(tiffStart, false) === 0x4949;
          const ifd0Offset = tiffStart + view.getUint32(tiffStart + 4, little);

          let make: string | undefined;
          let model: string | undefined;
          let exifIfdOffset: number | undefined;
          let dateTimeFallback: string | undefined;
          let dateTimeOriginal: string | undefined;

          const parseIfd = (ifdPos: number, isSubExif: boolean) => {
            if (ifdPos + 2 > view.byteLength) return;
            const count = view.getUint16(ifdPos, little);
            for (let i = 0; i < count; i++) {
              const entry = ifdPos + 2 + i * 12;
              if (entry + 12 > view.byteLength) break;
              const tag = view.getUint16(entry, little);
              const type = view.getUint16(entry + 2, little);
              const numVals = view.getUint32(entry + 4, little);
              const valueOffset = entry + 8;

              const readStringValue = (): string | undefined => {
                if (type !== 2 || numVals <= 0) return undefined;
                const pos = numVals <= 4 ? valueOffset : tiffStart + view.getUint32(valueOffset, little);
                if (pos < 0 || pos + numVals > view.byteLength) return undefined;
                return readAscii(view, pos, numVals).trim() || undefined;
              };

              if (!isSubExif) {
                if (tag === 0x010f) make = readStringValue();
                else if (tag === 0x0110) model = readStringValue();
                else if (tag === 0x0132) dateTimeFallback = readStringValue();
                else if (tag === 0x8769) exifIfdOffset = tiffStart + view.getUint32(valueOffset, little);
              } else {
                if (tag === 0x9003 || tag === 0x9004) {
                  const val = readStringValue();
                  if (val && !dateTimeOriginal) dateTimeOriginal = val;
                }
              }
            }
          };

          parseIfd(ifd0Offset, false);
          if (exifIfdOffset) parseIfd(exifIfdOffset, true);

          const rawDate = dateTimeOriginal || dateTimeFallback;
          const captureMs = rawDate ? parseExifDateTime(rawDate) || undefined : undefined;
          const metadata: DriveMediaMetadata = {};
          if (make) metadata.cameraMake = make;
          if (model) metadata.cameraModel = model;
          if (rawDate) metadata.time = rawDate;

          return {
            captureMs,
            metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
          };
        }
      }
      offset += segLen;
    }
  } catch {
    return {};
  }

  return {};
}

export interface LocalFolderLoadResult {
  folder: DriveFolderInfo;
  photos: DrivePhoto[];
  skippedCount: number;
}

export function loadLocalFolderFromFiles(
  fileList: FileList | File[],
  options: {
    includeSubfolders: boolean;
    folderNameOverride?: string;
    onProgress?: (loaded: number) => void;
  }
): LocalFolderLoadResult {
  const rawFiles = Array.from(fileList);
  const maxFiles = 5000;

  let detectedRootName = options.folderNameOverride || 'Thư mục máy tính';
  for (const f of rawFiles) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel && rel.includes('/')) {
      detectedRootName = rel.split('/')[0] || detectedRootName;
      break;
    }
  }

  const photos: DrivePhoto[] = [];
  let skippedCount = 0;

  for (let i = 0; i < rawFiles.length; i++) {
    const file = rawFiles[i];
    if (!isSupportedImageFile(file)) {
      skippedCount++;
      continue;
    }

    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const segments = relPath ? relPath.split('/') : [];

    // Skip previously generated FramePick output folders
    const dirSegments = segments.length > 1 ? segments.slice(1, -1) : [];
    if (
      dirSegments.some((seg) =>
        SKIP_FOLDER_PREFIXES.some((prefix) => seg.toLowerCase().startsWith(prefix))
      )
    ) {
      skippedCount++;
      continue;
    }

    if (!options.includeSubfolders && dirSegments.length > 0) {
      skippedCount++;
      continue;
    }

    if (photos.length >= maxFiles) break;

    const captureMs = file.lastModified || Date.now();
    const previewUrl = URL.createObjectURL(file);
    const folderPath = dirSegments.length > 0 ? dirSegments.join(' / ') : detectedRootName;

    photos.push({
      id: `local-${i}-${file.size}-${captureMs}`,
      name: file.name,
      mimeType: file.type || 'image/jpeg',
      size: file.size,
      source: 'local',
      localFile: file,
      localPreviewUrl: previewUrl,
      captureMs,
      captureLabel: formatCaptureLabel(captureMs),
      folderPath,
      tags: [],
      mark: 'unreviewed',
    });

    if (photos.length % 100 === 0) {
      options.onProgress?.(photos.length);
    }
  }

  photos.sort((a, b) => a.captureMs - b.captureMs || a.name.localeCompare(b.name));
  options.onProgress?.(photos.length);

  return {
    folder: {
      id: `local-${Date.now()}`,
      name: detectedRootName,
      source: 'local',
      canAddChildren: false,
      canMoveChildren: false,
      shared: false,
    },
    photos,
    skippedCount,
  };
}

/**
 * Enrich local photos in background with JPEG EXIF capture time & camera model
 * (non-blocking, keeps burst clustering accurate even after files were copied).
 */
export async function enrichLocalPhotosExif(
  photos: DrivePhoto[],
  shouldAbort?: () => boolean
): Promise<DrivePhoto[]> {
  const result = [...photos];
  const concurrency = 12;

  for (let i = 0; i < result.length; i += concurrency) {
    if (shouldAbort?.()) break;
    const batch = result.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (p, offset) => {
        if (!p.localFile) return;
        const { captureMs, metadata } = await readBasicJpegExif(p.localFile);
        if (!captureMs && !metadata) return;
        const idx = i + offset;
        const nextMs = captureMs || p.captureMs;
        result[idx] = {
          ...p,
          captureMs: nextMs,
          captureLabel: formatCaptureLabel(nextMs),
          imageMediaMetadata: {
            ...p.imageMediaMetadata,
            ...metadata,
          },
        };
      })
    );
  }

  return result;
}

export function revokeLocalPhotoUrls(photos: DrivePhoto[]) {
  for (const p of photos) {
    if (p.localPreviewUrl) {
      try {
        URL.revokeObjectURL(p.localPreviewUrl);
      } catch {
        // Ignore already-revoked URLs
      }
    }
  }
}

export function sanitizeFolderSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Khac';
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export interface LocalCopyResult {
  copied: number;
  failed: number;
  folderName: string;
  aborted: boolean;
}

/**
 * Copies selected/labeled local photos into organized subfolders inside a
 * user-chosen destination directory on disk using File System Access API.
 * Strictly READ + COPY only — never deletes or moves source files.
 */
export async function copyLocalPhotosToChosenDirectory(options: {
  photos: DrivePhoto[];
  parentFolderLabel: string;
  groupByLabel: boolean;
  onProgress?: (done: number, total: number) => void;
  shouldAbort?: () => boolean;
}): Promise<LocalCopyResult> {
  const win = window as Window & {
    showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error('UNSUPPORTED');
  }

  const rootHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
  const outputName = sanitizeFolderSegment(options.parentFolderLabel);
  const outputHandle = await rootHandle.getDirectoryHandle(outputName, { create: true });

  const subHandles = new Map<string, FileSystemDirectoryHandle>();
  const usedNames = new Map<string, Set<string>>();

  let copied = 0;
  let failed = 0;
  let aborted = false;

  for (let i = 0; i < options.photos.length; i++) {
    if (options.shouldAbort?.()) {
      aborted = true;
      break;
    }

    const photo = options.photos[i];
    if (!photo.localFile) {
      failed++;
      options.onProgress?.(copied + failed, options.photos.length);
      continue;
    }

    try {
      const subName = options.groupByLabel
        ? sanitizeFolderSegment(
            photo.folderLabel ||
              (photo.mark === 'keep'
                ? '01_Anh_Dep_Giu_Lai'
                : photo.mark === 'duplicate'
                  ? '02_Anh_Trung_Lap'
                  : photo.mark === 'blurry'
                    ? '03_Anh_Mo_Can_Xem'
                    : '00_Chua_Gan_Nhan')
          )
        : '';

      let targetDir = outputHandle;
      if (subName) {
        let cached = subHandles.get(subName);
        if (!cached) {
          cached = await outputHandle.getDirectoryHandle(subName, { create: true });
          subHandles.set(subName, cached);
        }
        targetDir = cached;
      }

      const bucketKey = subName || '__root__';
      let nameSet = usedNames.get(bucketKey);
      if (!nameSet) {
        nameSet = new Set<string>();
        usedNames.set(bucketKey, nameSet);
      }

      let fileName = photo.name;
      let dedup = 1;
      const dot = photo.name.lastIndexOf('.');
      const makeCandidate = (n: number) =>
        dot > 0
          ? `${photo.name.slice(0, dot)}_${n}${photo.name.slice(dot)}`
          : `${photo.name}_${n}`;

      while (true) {
        if (nameSet.has(fileName)) {
          fileName = makeCandidate(dedup++);
          continue;
        }
        let existsOnDisk = false;
        try {
          await targetDir.getFileHandle(fileName, { create: false });
          existsOnDisk = true;
        } catch {
          existsOnDisk = false;
        }
        if (existsOnDisk) {
          fileName = makeCandidate(dedup++);
          continue;
        }
        break;
      }
      nameSet.add(fileName);

      const fileHandle = await targetDir.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(photo.localFile);
      await writable.close();
      copied++;
    } catch {
      failed++;
    } finally {
      options.onProgress?.(copied + failed, options.photos.length);
    }
  }

  return {
    copied,
    failed,
    folderName: outputName,
    aborted,
  };
}

/**
 * Recursively collects File objects from drag-and-drop DataTransferItemList
 * (preserves relative paths inside webkitRelativePath-like field fallback).
 */
export async function readDroppedFiles(items: DataTransferItemList): Promise<{
  files: File[];
  rootFolderName?: string;
}> {
  const files: File[] = [];
  let rootFolderName: string | undefined;

  const traverseEntry = async (entry: FileSystemEntry, pathPrefix: string): Promise<void> => {
    if (entry.isFile) {
      await new Promise<void>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (f) => {
            if (!pathPrefix && f) {
              files.push(f);
            } else {
              try {
                Object.defineProperty(f, 'webkitRelativePath', {
                  value: `${pathPrefix}${f.name}`,
                  configurable: true,
                });
              } catch {
                // Ignore if read-only in some browsers
              }
              files.push(f);
            }
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      if (!rootFolderName) rootFolderName = entry.name;
      const dirReader = (entry as FileSystemDirectoryEntry).createReader();
      const readAllEntries = async (): Promise<FileSystemEntry[]> => {
        const all: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve) =>
            dirReader.readEntries(
              (entries) => resolve(entries),
              () => resolve([])
            )
          );
          if (batch.length === 0) break;
          all.push(...batch);
        }
        return all;
      };
      const entries = await readAllEntries();
      for (const child of entries) {
        await traverseEntry(child, `${pathPrefix}${entry.name}/`);
      }
    }
  };

  const entries: FileSystemEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  for (const entry of entries) {
    await traverseEntry(entry, '');
  }

  return { files, rootFolderName };
}
