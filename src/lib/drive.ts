import JSZip from 'jszip';
import {
  DriveFolderInfo,
  DriveFolderListItem,
  DrivePhoto,
  MarkStatus,
  OrganizeMode,
} from '../types';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';

export class DriveAuthError extends Error {
  constructor(message = 'Phiên đăng nhập Google Drive đã hết hạn. Vui lòng đăng nhập lại.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export function extractFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Match /folders/<id>
  const foldersMatch = /\/folders\/([a-zA-Z0-9_-]{10,})/.exec(trimmed);
  if (foldersMatch) return foldersMatch[1];

  // Match ?id=<id> or &id=<id>
  const idParamMatch = /[?&]id=([a-zA-Z0-9_-]{10,})/.exec(trimmed);
  if (idParamMatch) return idParamMatch[1];

  // Raw ID
  if (/^[a-zA-Z0-9_-]{15,120}$/.test(trimmed)) return trimmed;

  return null;
}

function parseExifTime(exifTime?: string, fallback?: string): { ms: number; label: string } {
  if (exifTime) {
    // EXIF format is often "YYYY:MM:DD HH:mm:ss"
    const normalized = exifTime.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(' ', 'T');
    const parsed = Date.parse(normalized);
    if (!Number.isNaN(parsed)) {
      return { ms: parsed, label: formatCaptureDate(parsed) };
    }
  }
  if (fallback) {
    const parsed = Date.parse(fallback);
    if (!Number.isNaN(parsed)) {
      return { ms: parsed, label: formatCaptureDate(parsed) };
    }
  }
  return { ms: 0, label: 'Không rõ giờ chụp' };
}

export function formatCaptureDate(ms: number): string {
  if (!ms) return 'Không rõ giờ chụp';
  const d = new Date(ms);
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function driveFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  return res;
}

export async function listRecentFolders(token: string): Promise<DriveFolderListItem[]> {
  const q = encodeURIComponent(
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  );
  const fields = encodeURIComponent(
    'files(id, name, modifiedTime, webViewLink, shared)'
  );
  const res = await driveFetch(
    `${DRIVE_API}/files?q=${q}&orderBy=modifiedTime%20desc&pageSize=18&fields=${fields}&includeItemsFromAllDrives=true&supportsAllDrives=true`,
    token
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || 'Không thể tải danh sách thư mục Google Drive.');
  }
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

export async function getFolderInfo(token: string, folderId: string): Promise<DriveFolderInfo> {
  const fields = encodeURIComponent(
    'id, name, mimeType, webViewLink, shared, capabilities(canAddChildren, canMoveChildrenOutOfDrive, canEdit)'
  );
  const res = await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=${fields}&supportsAllDrives=true`,
    token
  );
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        'Không tìm thấy thư mục. Kiểm tra lại đường link hoặc quyền truy cập của tài khoản Google này.'
      );
    }
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || 'Không thể đọc thông tin thư mục Drive.');
  }
  const data = await res.json();
  if (data.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('Đường link này không phải là một thư mục Google Drive.');
  }
  return {
    id: data.id,
    name: data.name || 'Thư mục không tên',
    webViewLink: data.webViewLink,
    canAddChildren: Boolean(data.capabilities?.canAddChildren),
    canMoveChildren: Boolean(data.capabilities?.canEdit),
    shared: Boolean(data.shared),
  };
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|tiff?|bmp|gif|cr2|cr3|nef|arw|dng|raf)$/i;

function parseExistingTags(description?: string, appProperties?: Record<string, string>): string[] {
  const fromProp = appProperties?.framepick_tags;
  if (fromProp) {
    try {
      const parsed = JSON.parse(fromProp);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return fromProp
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (description) {
    const match = /\[FramePick Tags:\s*([^\]]+)\]/i.exec(description);
    if (match) {
      return match[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function parseExistingMark(appProperties?: Record<string, string>): MarkStatus {
  const m = appProperties?.framepick_mark;
  if (m === 'keep' || m === 'duplicate' || m === 'blurry') return m;
  return 'unreviewed';
}

export async function listPhotosInFolder(
  token: string,
  rootFolderId: string,
  options?: {
    maxFiles?: number;
    includeSubfolders?: boolean;
    onProgress?: (loaded: number, folderName: string) => void;
  }
): Promise<DrivePhoto[]> {
  const maxFiles = options?.maxFiles ?? 5000;
  const includeSubfolders = options?.includeSubfolders ?? false;
  const onProgress = options?.onProgress;

  const allFiles: DrivePhoto[] = [];
  const queue: Array<{ id: string; path: string }> = [{ id: rootFolderId, path: '' }];
  const visited = new Set<string>([rootFolderId]);

  while (queue.length > 0 && allFiles.length < maxFiles) {
    const current = queue.shift()!;
    let pageToken: string | undefined;

    do {
      const q = encodeURIComponent(`'${current.id}' in parents and trashed = false`);
      const fields = encodeURIComponent(
        'nextPageToken, files(id, name, mimeType, size, thumbnailLink, webViewLink, createdTime, modifiedTime, description, appProperties, parents, imageMediaMetadata(width, height, time, cameraMake, cameraModel, exposureTime, aperture, isoSpeed, focalLength), capabilities(canEdit, canMoveItemWithinDrive))'
      );
      const url =
        `${DRIVE_API}/files?q=${q}&pageSize=1000&orderBy=name&fields=${fields}` +
        `&includeItemsFromAllDrives=true&supportsAllDrives=true` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');

      const res = await driveFetch(url, token);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || 'Không thể tải danh sách ảnh từ thư mục này.');
      }

      const data = await res.json();
      const files: Array<Record<string, any>> = Array.isArray(data.files) ? data.files : [];

      for (const f of files) {
        const mime: string = f.mimeType || '';
        const name: string = f.name || '';
        const isFolder = mime === 'application/vnd.google-apps.folder';

        if (isFolder) {
          // Skip FramePick output folders so re-scans never duplicate already-filtered copies/shortcuts
          const isOutputFolder =
            name.endsWith('_FramePick') ||
            name.endsWith('_Da_Loc') ||
            name === 'Da_Loc_FramePick' ||
            name === '01_Anh_Dep_Giu_Lai' ||
            name === '02_Anh_Trung_Lap_Da_Loc';
          if (includeSubfolders && !isOutputFolder && !visited.has(f.id)) {
            visited.add(f.id);
            queue.push({ id: f.id, path: current.path ? `${current.path}/${name}` : name });
          }
          continue;
        }

        const isImage = mime.startsWith('image/') || IMAGE_EXTENSIONS.test(name);
        if (!isImage) continue;

        const timeInfo = parseExifTime(f.imageMediaMetadata?.time, f.createdTime);
        const existingTags = parseExistingTags(f.description, f.appProperties);
        const existingMark = parseExistingMark(f.appProperties);

        allFiles.push({
          id: f.id,
          name,
          mimeType: mime,
          size: Number(f.size || 0),
          thumbnailLink: f.thumbnailLink,
          webViewLink: f.webViewLink,
          createdTime: f.createdTime,
          modifiedTime: f.modifiedTime,
          description: f.description,
          appProperties: f.appProperties,
          parents: f.parents,
          imageMediaMetadata: f.imageMediaMetadata,
          canEdit: Boolean(f.capabilities?.canEdit),
          canMove: Boolean(f.capabilities?.canMoveItemWithinDrive),
          captureMs: timeInfo.ms,
          captureLabel: timeInfo.label,
          folderPath: current.path || undefined,
          folderLabel: f.appProperties?.framepick_label || undefined,
          tags: existingTags,
          mark: existingMark,
          groupId: f.appProperties?.framepick_group || undefined,
          syncedToDrive: Boolean(
            f.appProperties?.framepick_mark ||
              f.appProperties?.framepick_label ||
              existingTags.length > 0
          ),
        });

        if (allFiles.length >= maxFiles) break;
      }

      onProgress?.(allFiles.length, current.path || 'Thư mục chính');
      pageToken = allFiles.length >= maxFiles ? undefined : data.nextPageToken;
    } while (pageToken);
  }

  return allFiles;
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<{ id: string; name: string; webViewLink?: string }> {
  const metadata: Record<string, any> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    metadata.parents = [parentId];
  }
  const res = await driveFetch(`${DRIVE_API}/files?fields=id,name,webViewLink&supportsAllDrives=true`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Không thể tạo thư mục "${name}" trên Google Drive.`);
  }
  return res.json();
}

export function buildDriveDescription(photo: DrivePhoto): string {
  const baseDesc = (photo.description || '')
    .replace(/\n?\[FramePick[^\]]*\]/gi, '')
    .trim();

  const statusText =
    photo.mark === 'keep'
      ? 'Giữ lại (Ảnh đẹp)'
      : photo.mark === 'duplicate'
        ? 'Trùng lặp / Gần giống'
        : photo.mark === 'blurry'
          ? 'Mờ / Cần kiểm tra'
          : 'Chưa xét';

  const lines: string[] = [];
  if (baseDesc) lines.push(baseDesc);
  lines.push(`[FramePick Trạng thái: ${statusText}]`);
  if (photo.folderLabel) {
    lines.push(`[FramePick Nhãn thư mục: ${photo.folderLabel}]`);
  }
  if (photo.tags.length > 0) {
    lines.push(`[FramePick Tags: ${photo.tags.join(', ')}]`);
  }
  if (photo.sharpnessScore !== undefined) {
    lines.push(`[FramePick Độ nét AI: ${photo.sharpnessScore.toFixed(1)}/10]`);
  }
  if (photo.aiReason) {
    lines.push(`[FramePick Ghi chú: ${photo.aiReason}]`);
  }
  return lines.join('\n');
}

export function buildAppProperties(photo: DrivePhoto): Record<string, string> {
  // Google Drive appProperties values are limited to 124 bytes total per key/value pair
  const tagsCompact = photo.tags.join(',').slice(0, 90);
  const props: Record<string, string> = {
    framepick_mark: photo.mark,
  };
  if (photo.folderLabel) props.framepick_label = photo.folderLabel.slice(0, 60);
  if (tagsCompact) props.framepick_tags = tagsCompact;
  if (photo.groupId) props.framepick_group = photo.groupId.slice(0, 60);
  return props;
}


/**
 * Strictly non-destructive organize helper: ONLY creates shortcuts or copies into
 * a separate target folder. Never deletes, moves, or removes originals from the source link.
 */
export async function organizePhotoToFolder(
  token: string,
  photo: DrivePhoto,
  targetFolderId: string,
  mode: OrganizeMode,
  applyPrefix: boolean,
  writeTags: boolean
): Promise<void> {
  const prefix = applyPrefix
    ? photo.mark === 'duplicate'
      ? '[TRUNG] '
      : photo.mark === 'blurry'
        ? '[MO] '
        : photo.mark === 'keep'
          ? '[GIU] '
          : ''
    : '';
  const targetName = `${prefix}${photo.name}`;

  if (mode === 'shortcut') {
    const res = await driveFetch(
      `${DRIVE_API}/files?fields=id&supportsAllDrives=true`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: targetName,
          mimeType: 'application/vnd.google-apps.shortcut',
          parents: [targetFolderId],
          shortcutDetails: { targetId: photo.id },
          ...(writeTags ? { description: buildDriveDescription(photo) } : {}),
        }),
      }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Không thể tạo lối tắt cho "${photo.name}".`);
    }
    return;
  }

  // mode === 'copy'
  const res = await driveFetch(
    `${DRIVE_API}/files/${encodeURIComponent(photo.id)}/copy?fields=id&supportsAllDrives=true`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: targetName,
        parents: [targetFolderId],
        ...(writeTags
          ? {
              description: buildDriveDescription(photo),
              appProperties: buildAppProperties(photo),
            }
          : {}),
      }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Không thể sao chép "${photo.name}".`);
  }
}

export async function downloadPhotosInZipParts(options: {
  photos: DrivePhoto[];
  token: string | null;
  baseName: string;
  quality: 'original' | 'light';
  groupByLabel: boolean;
  chunkSize?: number;
  shouldAbort?: () => boolean;
  onProgress?: (done: number, total: number, partLabel: string) => void;
}): Promise<{ downloaded: number; failed: number; partsCreated: number; aborted: boolean }> {
  const {
    photos,
    token,
    baseName,
    quality,
    groupByLabel,
    chunkSize = quality === 'original' ? 35 : 80,
    shouldAbort,
    onProgress,
  } = options;

  const resizeLocalImage = async (file: File, maxDim = 1200): Promise<Blob> => {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      const w = img.naturalWidth || 1;
      const h = img.naturalHeight || 1;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      if (scale >= 1) return file;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86)
      );
      return blob || file;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const safeBase = baseName.replace(/[^a-zA-Z0-9_\-\u00C0-\u024F\u1EA0-\u1EF9 ]/g, '').trim() || 'FramePick';
  const totalParts = Math.ceil(photos.length / chunkSize);
  let downloaded = 0;
  let failed = 0;
  let partsCreated = 0;
  let aborted = false;

  for (let pIdx = 0; pIdx < totalParts; pIdx++) {
    if (shouldAbort?.()) {
      aborted = true;
      break;
    }

    const slice = photos.slice(pIdx * chunkSize, (pIdx + 1) * chunkSize);
    const zip = new JSZip();
    const usedNames = new Set<string>();
    const partLabel = totalParts > 1 ? `Phần ${pIdx + 1}/${totalParts}` : 'Gói ZIP';

    const concurrency = 4;
    for (let i = 0; i < slice.length; i += concurrency) {
      if (shouldAbort?.()) {
        aborted = true;
        break;
      }

      const batch = slice.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async (photo) => {
          try {
            let blob: Blob;
            if (photo.source === 'local' && photo.localFile) {
              blob =
                quality === 'original'
                  ? photo.localFile
                  : await resizeLocalImage(photo.localFile, 1200);
            } else {
              if (!token) throw new DriveAuthError();
              const url =
                quality === 'original'
                  ? `/api/drive/download?fileId=${encodeURIComponent(photo.id)}`
                  : `/api/drive/thumbnail?fileId=${encodeURIComponent(photo.id)}&size=1200`;
              const res = await fetch(url, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (res.status === 401) throw new DriveAuthError();
              if (!res.ok) throw new Error('fetch failed');
              blob = await res.blob();
            }

            const subFolder = groupByLabel
              ? sanitizeFolderSegment(
                  photo.folderLabel ||
                    (photo.mark === 'keep'
                      ? '01_Giu_Lai'
                      : photo.mark === 'duplicate'
                        ? '02_Trung_Lap'
                        : photo.mark === 'blurry'
                          ? '03_Mo_Loi'
                          : '00_Chua_Gan_Nhan')
                )
              : '';

            let fileName = photo.name;
            if (quality === 'light' && !/\.(jpe?g|png|webp)$/i.test(fileName)) {
              fileName = `${fileName}.jpg`;
            }
            let entryPath = subFolder ? `${subFolder}/${fileName}` : fileName;
            let dedup = 1;
            while (usedNames.has(entryPath)) {
              const dot = fileName.lastIndexOf('.');
              const altName =
                dot > 0
                  ? `${fileName.slice(0, dot)}_${dedup}${fileName.slice(dot)}`
                  : `${fileName}_${dedup}`;
              entryPath = subFolder ? `${subFolder}/${altName}` : altName;
              dedup++;
            }
            usedNames.add(entryPath);
            zip.file(entryPath, blob);
            downloaded++;
          } catch (err) {
            if (err instanceof DriveAuthError) throw err;
            failed++;
          } finally {
            onProgress?.(downloaded + failed, photos.length, partLabel);
          }
        })
      );
    }

    if (aborted && Object.keys(zip.files).length === 0) break;

    if (Object.keys(zip.files).length > 0) {
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const partSuffix = totalParts > 1 ? `_Phan_${pIdx + 1}` : '';
      const dlUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `${safeBase}${partSuffix}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(dlUrl), 15000);
      partsCreated++;
    }
  }

  return { downloaded, failed, partsCreated, aborted };
}

function sanitizeFolderSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Khac';
}

export function exportPhotosCsv(photos: DrivePhoto[], folderName: string) {
  const headers = [
    'Tên ảnh',
    'Nhóm',
    'Đánh dấu',
    'Đề xuất AI',
    'Độ nét (1-10)',
    'Ánh sáng',
    'Ghi chú nét/mắt',
    'Lý do AI',
    'Thẻ tự động',
    'Thời điểm chụp',
    'Dung lượng (MB)',
    'Liên kết Drive',
  ];

  const markLabel = (m: MarkStatus) =>
    m === 'keep'
      ? 'Giữ lại'
      : m === 'duplicate'
        ? 'Trùng lặp'
        : m === 'blurry'
          ? 'Mờ / Lỗi'
          : 'Chưa xét';

  const escape = (v: string | number | undefined) => {
    const s = String(v ?? '');
    return `"${s.replace(/"/g, '""')}"`;
  };

  const rows = photos.map((p) =>
    [
      p.name,
      p.groupId || 'Ảnh lẻ',
      markLabel(p.mark),
      p.recommendedRole || '',
      p.sharpnessScore !== undefined ? p.sharpnessScore.toFixed(1) : '',
      p.exposureNote || '',
      p.focusNote || '',
      p.aiReason || '',
      p.tags.join('; '),
      p.captureLabel,
      p.size > 0 ? (p.size / (1024 * 1024)).toFixed(2) : '',
      p.webViewLink || '',
    ]
      .map(escape)
      .join(',')
  );

  const csvContent = '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `FramePick_${folderName.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
