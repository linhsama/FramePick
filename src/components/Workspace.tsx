import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  FolderOpen,
  Search,
  FolderPlus,
  Download,
  RefreshCw,
  LogOut,
  Check,
  ExternalLink,
  ArrowLeft,
  Columns2,
  Loader2,
  CheckCircle2,
  X,
  Zap,
  ChevronDown,
  HardDrive,
  Undo2,
  SlidersHorizontal,
  Keyboard,
  Sparkles,
  CheckCheck,
  LayoutGrid,
  Play,
} from 'lucide-react';
import {
  ConfirmActionConfig,
  DriveFolderInfo,
  DriveFolderListItem,
  DrivePhoto,
  GridDensity,
  MarkStatus,
  RecommendedRole,
  ScanProgress,
  SensitivityPreset,
  SimilarityGroup,
  WorkspaceTab,
} from '../types';
import {
  DriveAuthError,
  createDriveFolder,
  downloadPhotosInZipParts,
  exportPhotosCsv,
  extractFolderId,
  getFolderInfo,
  listPhotosInFolder,
  listRecentFolders,
  organizePhotoToFolder,
} from '../lib/drive';
import {
  assignSessionLabels,
  clusterSimilarPhotos,
  computePhotoFeatures,
  computeVisualSimilarity,
  fetchAiThumbnailDataUrl,
  formatTimeRange,
  pickBestPhotoInGroup,
} from '../lib/similarity';
import {
  copyLocalPhotosToChosenDirectory,
  enrichLocalPhotosExif,
  loadLocalFolderFromFiles,
  readDroppedFiles,
  revokeLocalPhotoUrls,
  supportsDirectoryPicker,
} from '../lib/local';
import { formatAuthErrorMessage, googleSignIn, isPopupDismissedError } from '../lib/auth';
import { PhotoCard } from './PhotoCard';
import { CompareModal } from './CompareModal';
import { LabelBucketSummary, OrganizeModal, OrganizeRequest } from './OrganizeModal';
import { DownloadModal, DownloadRequest } from './DownloadModal';
import { ConfirmDialog } from './ConfirmDialog';
import { FloatingSelectionBar } from './FloatingSelectionBar';
import { SmartToolsPanel } from './SmartToolsPanel';
import { ShortcutsModal } from './ShortcutsModal';

interface WorkspaceProps {
  user: User | null;
  token: string | null;
  initialLocalFiles?: File[] | null;
  onConsumeInitialLocalFiles?: () => void;
  onRequestGoogleSignIn?: () => void;
  onTokenRefreshed: (user: User, token: string) => void;
  onSignOut: () => void;
  onExitLocalMode?: () => void;
}

interface NoticeBanner {
  type: 'success' | 'error' | 'info';
  text: string;
  linkUrl?: string;
  linkLabel?: string;
  showQuickActions?: boolean;
  showUndo?: boolean;
}

interface UndoPhotoState {
  mark: MarkStatus;
  folderLabel?: string;
  recommendedRole?: RecommendedRole;
  groupId?: string;
  duplicateOfId?: string;
  duplicateOfName?: string;
  similarityToBest?: number;
}

interface UndoSnapshot {
  label: string;
  photoStates: Map<string, UndoPhotoState>;
  groups: SimilarityGroup[];
}

interface StoredPrefs {
  sensitivity?: SensitivityPreset;
  burstWindowSec?: number;
  gridDensity?: GridDensity;
  dimFlagged?: boolean;
  autoAdvance?: boolean;
  includeSubfolders?: boolean;
}

const PREFS_STORAGE_KEY = 'framepick_workspace_prefs_v1';
const GROUPS_PAGE_SIZE = 20;
const PHOTOS_PAGE_SIZE = 60;
const MAX_UNDO_STACK = 15;

function sensitivityToThreshold(preset: SensitivityPreset): number {
  if (preset === 'strict') return 90;
  if (preset === 'relaxed') return 78;
  return 84;
}

function loadStoredPrefs(): StoredPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredPrefs;
  } catch {
    return {};
  }
}

export function Workspace({
  user,
  token,
  initialLocalFiles,
  onConsumeInitialLocalFiles,
  onRequestGoogleSignIn,
  onTokenRefreshed,
  onSignOut,
  onExitLocalMode,
}: WorkspaceProps) {
  const initialPrefs = useMemo(() => loadStoredPrefs(), []);

  // Folder picker state
  const [folderUrlInput, setFolderUrlInput] = useState('');
  const [includeSubfolders, setIncludeSubfolders] = useState(
    initialPrefs.includeSubfolders ?? true
  );
  const [recentFolders, setRecentFolders] = useState<DriveFolderListItem[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(true);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [loadStatusText, setLoadStatusText] = useState('');

  // Active folder state
  const [activeFolder, setActiveFolder] = useState<DriveFolderInfo | null>(null);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);
  const [photos, setPhotos] = useState<DrivePhoto[]>([]);
  const [groups, setGroups] = useState<SimilarityGroup[]>([]);

  // Persisted user preferences
  const [sensitivity, setSensitivity] = useState<SensitivityPreset>(
    initialPrefs.sensitivity || 'balanced'
  );
  const [burstWindowSec, setBurstWindowSec] = useState<number>(
    initialPrefs.burstWindowSec || 45
  );
  const [gridDensity, setGridDensity] = useState<GridDensity>(
    initialPrefs.gridDensity || 'comfortable'
  );
  const [dimFlagged, setDimFlagged] = useState<boolean>(initialPrefs.dimFlagged ?? true);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(initialPrefs.autoAdvance ?? true);
  const [smartToolsOpen, setSmartToolsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);

  // Persist user preferences to localStorage
  useEffect(() => {
    try {
      const payload: StoredPrefs = {
        sensitivity,
        burstWindowSec,
        gridDensity,
        dimFlagged,
        autoAdvance,
        includeSubfolders,
      };
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [sensitivity, burstWindowSec, gridDensity, dimFlagged, autoAdvance, includeSubfolders]);

  // UI view state & pagination (keeps DOM butter-smooth for 2,000+ photos)
  const [tab, setTab] = useState<WorkspaceTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedPhotoId, setFocusedPhotoId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [visibleGroupsCount, setVisibleGroupsCount] = useState(GROUPS_PAGE_SIZE);
  const [visibleStandaloneCount, setVisibleStandaloneCount] = useState(PHOTOS_PAGE_SIZE);
  const [visibleGridCount, setVisibleGridCount] = useState(PHOTOS_PAGE_SIZE);
  const [isDraggingLocal, setIsDraggingLocal] = useState(false);
  const localFolderInputRef = useRef<HTMLInputElement>(null);
  const localFilesInputRef = useRef<HTMLInputElement>(null);
  const localLoadTokenRef = useRef(0);
  const lastConsumedFilesRef = useRef<File[] | null>(null);
  const lastSelectedIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const photosRef = useRef<DrivePhoto[]>([]);
  photosRef.current = photos;
  const groupsRef = useRef<SimilarityGroup[]>([]);
  groupsRef.current = groups;

  // Sorting & filtering state (works across BOTH groups & photo grids!)
  const [groupSort, setGroupSort] = useState<'time-asc' | 'time-desc' | 'size-desc' | 'sim-desc'>(
    'time-asc'
  );
  const [groupFilter, setGroupFilter] = useState<
    'all' | 'unreviewed' | 'has-keep' | 'min3' | 'high-sim'
  >('all');
  const [photoSort, setPhotoSort] = useState<
    'time-asc' | 'time-desc' | 'sharp-desc' | 'sharp-asc' | 'sim-desc' | 'size-desc' | 'name-asc'
  >('time-asc');
  const [filterStatus, setFilterStatus] = useState<'all' | MarkStatus>('all');
  const [filterLabel, setFilterLabel] = useState<string>('all');
  const [filterQuality, setFilterQuality] = useState<
    'all' | 'sharp' | 'blurry' | 'Đủ sáng' | 'Thiếu sáng' | 'Cháy sáng'
  >('all');
  const [filterOrientation, setFilterOrientation] = useState<'all' | 'Ảnh ngang' | 'Ảnh dọc'>(
    'all'
  );

  // Scanning & AI state
  const [scanProgress, setScanProgress] = useState<ScanProgress>({
    phase: 'idle',
    current: 0,
    total: 0,
    label: '',
  });
  const abortRef = useRef(false);
  const scanPhaseRef = useRef<ScanProgress['phase']>('idle');
  scanPhaseRef.current = scanProgress.phase;
  const pendingAutoFilterRef = useRef(false);

  // In-place re-auth modal so 2,000-photo progress is never lost on token expiry
  const [reauthNeeded, setReauthNeeded] = useState<string | null>(null);
  const [isReauthing, setIsReauthing] = useState(false);

  // Modals & notifications
  const [compareState, setCompareState] = useState<{
    photoId: string;
    referenceId?: string | null;
    scopeIds: string[];
    groupId?: string;
  } | null>(null);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [downloadMode, setDownloadMode] = useState<'selected' | 'all' | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmActionConfig | null>(null);
  const [notice, setNotice] = useState<NoticeBanner | null>(null);

  const handleAuthExpired = useCallback((message: string) => {
    abortRef.current = true;
    setReauthNeeded(message);
  }, []);

  const handleInPlaceReauth = async () => {
    if (isReauthing) return;
    setIsReauthing(true);
    try {
      const result = await googleSignIn();
      onTokenRefreshed(result.user, result.accessToken);
      setReauthNeeded(null);
      setNotice({
        type: 'success',
        text: 'Đã gia hạn phiên Google Drive. Toàn bộ kết quả quét và đánh dấu của bạn vẫn được giữ nguyên.',
      });
    } catch (err) {
      setNotice({
        type: isPopupDismissedError(err) ? 'info' : 'error',
        text: formatAuthErrorMessage(err),
      });
    } finally {
      setIsReauthing(false);
    }
  };

  // Revoke any local preview Object URLs on real unmount (deferred so React StrictMode remount never kills live URLs)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const snapshot = photosRef.current;
      window.setTimeout(() => {
        if (!mountedRef.current) {
          revokeLocalPhotoUrls(snapshot);
        }
      }, 0);
    };
  }, []);

  // Set webkitdirectory imperatively whenever the picker screen mounts so macOS/Chrome/Safari always honor folder selection
  useEffect(() => {
    if (activeFolder) return;
    const el = localFolderInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
      (el as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true;
    }
  }, [activeFolder]);

  const resetFolderUiState = useCallback(() => {
    setFolderError(null);
    setNotice(null);
    setSelectedTag(null);
    setSearchQuery('');
    setFilterStatus('all');
    setFilterLabel('all');
    setFilterQuality('all');
    setFilterOrientation('all');
    setGroupFilter('all');
    setGroupSort('time-asc');
    setPhotoSort('time-asc');
    setSelectedIds(new Set());
    setFocusedPhotoId(null);
    setLabelDraft('');
    setUndoStack([]);
    lastSelectedIdRef.current = null;
    setVisibleGroupsCount(GROUPS_PAGE_SIZE);
    setVisibleStandaloneCount(PHOTOS_PAGE_SIZE);
    setVisibleGridCount(PHOTOS_PAGE_SIZE);
    setScanProgress({ phase: 'idle', current: 0, total: 0, label: '' });
  }, []);

  // Load recent Drive folders on mount when authenticated
  const fetchFolders = useCallback(async () => {
    if (!token) {
      setIsLoadingFolders(false);
      setRecentFolders([]);
      return;
    }
    setIsLoadingFolders(true);
    setFolderError(null);
    try {
      const list = await listRecentFolders(token);
      setRecentFolders(list);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
        return;
      }
      setFolderError(
        err instanceof Error ? err.message : 'Không thể tải danh sách thư mục Drive.'
      );
    } finally {
      setIsLoadingFolders(false);
    }
  }, [token, handleAuthExpired]);

  useEffect(() => {
    fetchFolders();
  }, [fetchFolders]);

  // Reset pagination whenever filters/tabs change
  useEffect(() => {
    setVisibleGridCount(PHOTOS_PAGE_SIZE);
  }, [tab, searchQuery, selectedTag]);

  const openLocalFiles = useCallback(
    async (files: FileList | File[], folderNameOverride?: string, autoFilter = true) => {
      const snapshot = Array.from(files || []);
      if (snapshot.length === 0) return;

      const myLoadToken = ++localLoadTokenRef.current;
      abortRef.current = false;
      revokeLocalPhotoUrls(photosRef.current);
      resetFolderUiState();
      setIsLoadingPhotos(true);
      setLoadStatusText('Đang đọc ảnh từ thư mục máy tính...');

      try {
        const result = loadLocalFolderFromFiles(snapshot, {
          includeSubfolders,
          folderNameOverride,
          onProgress: (loaded) => {
            setLoadStatusText(`Đã đọc ${loaded.toLocaleString('vi-VN')} ảnh trên máy...`);
          },
        });

        if (myLoadToken !== localLoadTokenRef.current) {
          revokeLocalPhotoUrls(result.photos);
          return;
        }

        if (result.photos.length === 0) {
          pendingAutoFilterRef.current = false;
          setActiveFolder(null);
          setPhotos([]);
          setGroups([]);
          setFolderError(
            'Không tìm thấy tệp ảnh hợp lệ nào trong thư mục đã chọn. Thử bật "Quét cả thư mục con" hoặc bấm "Chọn nhiều ảnh".'
          );
          return;
        }

        // Enrich EXIF capture time & camera model BEFORE triggering clustering so there is no race condition
        let finalPhotos = result.photos;
        setLoadStatusText(
          `Đang đọc thời gian chụp EXIF (${result.photos.length.toLocaleString('vi-VN')} ảnh)...`
        );
        try {
          const enriched = await enrichLocalPhotosExif(
            result.photos,
            () => abortRef.current || myLoadToken !== localLoadTokenRef.current
          );
          if (myLoadToken !== localLoadTokenRef.current) {
            revokeLocalPhotoUrls(result.photos);
            return;
          }
          finalPhotos = enriched;
        } catch {
          // Keep file lastModified fallback if EXIF parsing fails on any image
        }

        finalPhotos.sort((a, b) => a.captureMs - b.captureMs || a.name.localeCompare(b.name));

        pendingAutoFilterRef.current = autoFilter && finalPhotos.length > 0;
        setActiveFolder(result.folder);
        setPhotos(finalPhotos);
        setGroups([]);
        setTab('all');
      } catch (err) {
        pendingAutoFilterRef.current = false;
        setFolderError(
          err instanceof Error ? err.message : 'Không thể đọc thư mục ảnh trên máy tính.'
        );
      } finally {
        if (myLoadToken === localLoadTokenRef.current) {
          setIsLoadingPhotos(false);
          setLoadStatusText('');
        }
      }
    },
    [includeSubfolders, resetFolderUiState]
  );

  // Auto-open local folder when handed off from SignedOutLanding (guarded against StrictMode double-invoke)
  useEffect(() => {
    if (
      initialLocalFiles &&
      initialLocalFiles.length > 0 &&
      lastConsumedFilesRef.current !== initialLocalFiles
    ) {
      const files = initialLocalFiles;
      lastConsumedFilesRef.current = files;
      onConsumeInitialLocalFiles?.();
      void openLocalFiles(files, undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLocalFiles]);

  const executeCloseActiveFolder = useCallback(() => {
    abortRef.current = true;
    revokeLocalPhotoUrls(photosRef.current);
    setPhotos([]);
    setGroups([]);
    setActiveFolder(null);
    setFocusedPhotoId(null);
    setSelectedIds(new Set());
    if (!token && onExitLocalMode) {
      onExitLocalMode();
    }
  }, [token, onExitLocalMode]);

  const handleCloseActiveFolder = useCallback(() => {
    const busyNow =
      scanPhaseRef.current === 'hashing' ||
      scanPhaseRef.current === 'clustering' ||
      scanPhaseRef.current === 'writing-drive' ||
      scanPhaseRef.current === 'downloading';

    if (busyNow) {
      setConfirmConfig({
        title: 'Đang xử lý — bạn chắc chắn muốn dừng và quay lại?',
        description:
          'Tiến trình lọc hoặc lưu ảnh đang chạy sẽ bị tạm dừng và bạn sẽ quay về màn hình chọn thư mục.',
        details: ['Ảnh gốc trên máy tính và Google Drive hoàn toàn không bị ảnh hưởng.'],
        confirmLabel: 'Dừng & quay lại',
        danger: true,
        onConfirm: async () => {
          setConfirmConfig(null);
          executeCloseActiveFolder();
        },
      });
      return;
    }

    if (photosRef.current.some((p) => p.dHash || p.mark !== 'unreviewed')) {
      setConfirmConfig({
        title: 'Đóng thư mục hiện tại?',
        description:
          'Kết quả lọc và các đánh dấu giữ/trùng chưa lưu trong phiên này sẽ bị xoá khi bạn rời khỏi màn hình xem trước.',
        details: [
          'Nếu chưa lưu, hãy nhấn Huỷ rồi bấm "Tải ảnh OK" hoặc "Chép/Lưu thư mục".',
          'Ảnh gốc luôn được giữ nguyên 100%.',
        ],
        confirmLabel: 'Đóng thư mục',
        onConfirm: async () => {
          setConfirmConfig(null);
          executeCloseActiveFolder();
        },
      });
      return;
    }

    executeCloseActiveFolder();
  }, [executeCloseActiveFolder]);

  const openFolderById = useCallback(
    async (folderId: string, autoFilter = false) => {
      if (!token) {
        onRequestGoogleSignIn?.();
        return;
      }
      abortRef.current = true;
      revokeLocalPhotoUrls(photosRef.current);
      pendingAutoFilterRef.current = autoFilter;
      setIsLoadingPhotos(true);
      resetFolderUiState();
      setLoadStatusText('Đang đọc thông tin thư mục...');

      try {
        const info = await getFolderInfo(token, folderId);
        const list = await listPhotosInFolder(token, folderId, {
          maxFiles: 5000,
          includeSubfolders,
          onProgress: (loaded, sub) => {
            setLoadStatusText(`Đã tìm thấy ${loaded.toLocaleString('vi-VN')} ảnh (${sub})...`);
          },
        });
        setActiveFolder({ ...info, source: 'drive' });
        setPhotos(list);
        setGroups([]);
        setTab('all');
        if (list.length === 0) {
          pendingAutoFilterRef.current = false;
        }
      } catch (err) {
        pendingAutoFilterRef.current = false;
        if (err instanceof DriveAuthError) {
          handleAuthExpired(err.message);
          return;
        }
        setFolderError(
          err instanceof Error ? err.message : 'Không thể mở thư mục Google Drive.'
        );
      } finally {
        setIsLoadingPhotos(false);
        setLoadStatusText('');
      }
    },
    [token, includeSubfolders, handleAuthExpired, resetFolderUiState, onRequestGoogleSignIn]
  );

  const handleOpenFromUrl = (e?: React.FormEvent, autoFilter = true) => {
    e?.preventDefault();
    const id = extractFolderId(folderUrlInput);
    if (!id) {
      setFolderError(
        'Đường link chưa hợp lệ. Hãy dán link thư mục Google Drive (dạng .../folders/...).'
      );
      return;
    }
    openFolderById(id, autoFilter);
  };

  const handleLocalDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingLocal(false);
    if (isLoadingPhotos) return;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsLoadingPhotos(true);
      setLoadStatusText('Đang quét thư mục vừa kéo thả...');
      try {
        const { files, rootFolderName } = await readDroppedFiles(e.dataTransfer.items);
        setIsLoadingPhotos(false);
        if (files.length > 0) {
          openLocalFiles(files, rootFolderName, true);
        } else {
          setFolderError('Không tìm thấy tệp ảnh hợp lệ trong mục vừa thả.');
        }
      } catch {
        setIsLoadingPhotos(false);
        setLoadStatusText('');
        setFolderError('Không thể đọc thư mục vừa thả. Hãy thử nhấn nút "Mở thư mục trên máy".');
      }
    } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      openLocalFiles(e.dataTransfer.files, undefined, true);
    }
  };

  const navigablePhotoIdsRef = useRef<string[]>([]);

  const pushUndoSnapshot = useCallback((label: string) => {
    const snapMap = new Map<string, UndoPhotoState>();
    for (const p of photosRef.current) {
      snapMap.set(p.id, {
        mark: p.mark,
        folderLabel: p.folderLabel,
        recommendedRole: p.recommendedRole,
        groupId: p.groupId,
        duplicateOfId: p.duplicateOfId,
        duplicateOfName: p.duplicateOfName,
        similarityToBest: p.similarityToBest,
      });
    }
    const groupsSnap = groupsRef.current.map((g) => ({ ...g, photoIds: [...g.photoIds] }));
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STACK - 1)), { label, photoStates: snapMap, groups: groupsSnap }]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setPhotos((curr) =>
        curr.map((p) => {
          const saved = last.photoStates.get(p.id);
          if (!saved) return p;
          return {
            ...p,
            mark: saved.mark,
            folderLabel: saved.folderLabel,
            recommendedRole: saved.recommendedRole,
            groupId: saved.groupId,
            duplicateOfId: saved.duplicateOfId,
            duplicateOfName: saved.duplicateOfName,
            similarityToBest: saved.similarityToBest,
          };
        })
      );
      setGroups(last.groups);
      setNotice({
        type: 'info',
        text: `Đã hoàn tác: ${last.label}.`,
      });
      return prev.slice(0, -1);
    });
  }, []);

  const handleMark = useCallback(
    (photoId: string, mark: MarkStatus) => {
      pushUndoSnapshot('đánh dấu ảnh');
      setFocusedPhotoId(photoId);
      setPhotos((prev) =>
        prev.map((p) => (p.id === photoId ? { ...p, mark, syncedToDrive: false } : p))
      );
    },
    [pushUndoSnapshot]
  );

  const handleUpdateTags = useCallback((photoId: string, tags: string[]) => {
    setPhotos((prev) =>
      prev.map((p) => (p.id === photoId ? { ...p, tags, syncedToDrive: false } : p))
    );
  }, []);

  const handleToggleSelect = useCallback((photoId: string, shiftKey = false) => {
    setFocusedPhotoId(photoId);
    const navIds = navigablePhotoIdsRef.current;
    if (shiftKey && lastSelectedIdRef.current && navIds.length > 0) {
      const a = navIds.indexOf(lastSelectedIdRef.current);
      const b = navIds.indexOf(photoId);
      if (a >= 0 && b >= 0) {
        const [start, end] = a < b ? [a, b] : [b, a];
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) {
            next.add(navIds[i]);
          }
          return next;
        });
        lastSelectedIdRef.current = photoId;
        return;
      }
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
    lastSelectedIdRef.current = photoId;
  }, []);

  const handleSelectAllVisible = useCallback(() => {
    const navIds = navigablePhotoIdsRef.current;
    if (navIds.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of navIds) next.add(id);
      return next;
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, []);

  const handleAssignLabelToSelected = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = labelDraft.trim();
    if (!cleaned || selectedIds.size === 0) return;
    pushUndoSnapshot(`gán nhãn "${cleaned}"`);
    setPhotos((prev) =>
      prev.map((p) =>
        selectedIds.has(p.id) ? { ...p, folderLabel: cleaned, syncedToDrive: false } : p
      )
    );
    setNotice({
      type: 'success',
      text: `Đã gán nhãn thư mục "${cleaned}" cho ${selectedIds.size.toLocaleString('vi-VN')} ảnh.`,
      showUndo: true,
    });
    setLabelDraft('');
  };

  const handleMarkSelected = (mark: MarkStatus) => {
    if (selectedIds.size === 0) return;
    pushUndoSnapshot(`đánh dấu hàng loạt (${selectedIds.size} ảnh)`);
    const labelMap: Record<MarkStatus, string | undefined> = {
      keep: '01_Anh_Dep_Giu_Lai',
      duplicate: '02_Anh_Trung_Lap',
      blurry: '03_Anh_Mo_Can_Xem',
      unreviewed: undefined,
    };
    setPhotos((prev) =>
      prev.map((p) =>
        selectedIds.has(p.id)
          ? { ...p, mark, folderLabel: labelMap[mark] ?? p.folderLabel, syncedToDrive: false }
          : p
      )
    );
    setNotice({
      type: 'success',
      text: `Đã cập nhật trạng thái cho ${selectedIds.size.toLocaleString('vi-VN')} ảnh.`,
      showUndo: true,
    });
  };

  const handleDownloadConfirm = async (req: DownloadRequest) => {
    const mode = downloadMode;
    setDownloadMode(null);
    if (!mode || !activeFolder) return;

    const targetPhotos =
      mode === 'selected'
        ? selectedIds.size > 0
          ? photos.filter((p) => selectedIds.has(p.id))
          : photos.filter((p) => p.mark === 'keep')
        : photos;

    if (targetPhotos.length === 0) return;
    abortRef.current = false;

    setScanProgress({
      phase: 'downloading',
      current: 0,
      total: targetPhotos.length,
      label: `Đang chuẩn bị tải ${targetPhotos.length.toLocaleString('vi-VN')} ảnh...`,
    });

    try {
      const result = await downloadPhotosInZipParts({
        photos: targetPhotos,
        token,
        baseName: req.folderName || `${activeFolder.name}_FramePick`,
        quality: req.quality,
        groupByLabel: req.groupByLabel,
        shouldAbort: () => abortRef.current,
        onProgress: (done, total, partLabel) => {
          setScanProgress({
            phase: 'downloading',
            current: done,
            total,
            label: `Đang đóng gói ${partLabel} (${done.toLocaleString('vi-VN')}/${total.toLocaleString('vi-VN')} ảnh)...`,
          });
        },
      });

      setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất tải xuống' });
      if (result.aborted) {
        setNotice({
          type: 'info',
          text: `Đã dừng tải sau ${result.downloaded} ảnh (${result.partsCreated} file ZIP đã tải).`,
        });
      } else {
        setNotice({
          type: result.failed > 0 ? 'error' : 'success',
          text:
            result.failed > 0
              ? `Đã tải ${result.downloaded} ảnh (${result.partsCreated} ZIP), có ${result.failed} ảnh lỗi quyền hoặc không đọc được.`
              : `Đã tải xong ${result.downloaded.toLocaleString('vi-VN')} ảnh về máy (${result.partsCreated} file ZIP). Ảnh trong link gốc giữ nguyên 100%.`,
        });
      }
    } catch (err) {
      setScanProgress({ phase: 'idle', current: 0, total: 0, label: '' });
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
      } else {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Lỗi khi tải ảnh về máy.',
        });
      }
    }
  };

  const hashedCount = useMemo(
    () => photos.reduce((acc, p) => acc + (p.dHash ? 1 : 0), 0),
    [photos]
  );
  const hasFeatures = hashedCount > 0;

  const applyClustering = useCallback(
    (sourcePhotos: DrivePhoto[], threshold: number, windowSec: number) => {
      const { groups: newGroups } = clusterSimilarPhotos(sourcePhotos, threshold, windowSec);
      const idToGroup = new Map<string, string>();
      for (const g of newGroups) {
        for (const pid of g.photoIds) idToGroup.set(pid, g.id);
      }
      setGroups(newGroups);
      setVisibleGroupsCount(GROUPS_PAGE_SIZE);
      setPhotos((prev) => prev.map((p) => ({ ...p, groupId: idToGroup.get(p.id) })));
      return newGroups;
    },
    []
  );

  const enrichPhotosWithGroups = useCallback(
    (
      sourcePhotos: DrivePhoto[],
      newGroups: SimilarityGroup[],
      applyAutoMarks: boolean
    ): DrivePhoto[] => {
      const idToGroup = new Map<string, SimilarityGroup>();
      const anchorByGroup = new Map<string, DrivePhoto>();
      const mapById = new Map(sourcePhotos.map((p) => [p.id, p]));

      for (const g of newGroups) {
        const members = g.photoIds
          .map((id) => mapById.get(id))
          .filter((p): p is DrivePhoto => Boolean(p));
        if (members.length < 2) continue;
        const best = pickBestPhotoInGroup(members) || members[0];
        anchorByGroup.set(g.id, best);
        for (const pid of g.photoIds) idToGroup.set(pid, g);
      }

      return sourcePhotos.map((p) => {
        const grp = idToGroup.get(p.id);
        const anchor = grp ? anchorByGroup.get(grp.id) : undefined;
        const sharp = p.sharpnessScore;

        let role = p.recommendedRole;
        let reason = p.aiReason;
        let nextMark: MarkStatus = p.mark;
        let nextLabel = p.folderLabel;
        let duplicateOfId: string | undefined;
        let duplicateOfName: string | undefined;
        let similarityToBest: number | undefined;

        if (grp && anchor) {
          if (p.id === anchor.id) {
            if (!p.aiAnalyzed) {
              role = 'best';
              reason = `OK nhất trong nhóm (${sharp?.toFixed(1) ?? '—'}/10 · ${p.exposureNote || 'Đủ sáng'})`;
            }
            if (applyAutoMarks) {
              nextMark = 'keep';
              nextLabel = '01_Anh_Dep_Giu_Lai';
            }
          } else {
            duplicateOfId = anchor.id;
            duplicateOfName = anchor.name;
            similarityToBest = computeVisualSimilarity(p, anchor);
            if (!p.aiAnalyzed) {
              if (sharp !== undefined && sharp < 3.8) {
                role = 'blurry';
                reason = `Trùng ${similarityToBest}% với ${anchor.name} · Độ nét thấp (${sharp.toFixed(1)}/10)`;
              } else {
                role = 'similar';
                reason = `Trùng ${similarityToBest}% với ${anchor.name} (${sharp?.toFixed(1) ?? '—'}/10)`;
              }
            }
            if (applyAutoMarks) {
              if (sharp !== undefined && sharp < 3.8) {
                nextMark = 'blurry';
                nextLabel = '03_Anh_Mo_Can_Xem';
              } else if (p.recommendedRole === 'blurry') {
                nextMark = 'blurry';
                nextLabel = '03_Anh_Mo_Can_Xem';
              } else {
                nextMark = 'duplicate';
                nextLabel = '02_Anh_Trung_Lap';
              }
            }
          }
        } else {
          if (!p.aiAnalyzed) {
            if (sharp !== undefined && sharp < 3.6) {
              role = 'blurry';
              reason = `Ảnh hơi mờ / rung tay (${sharp.toFixed(1)}/10)`;
            } else {
              role = 'unique';
              reason = `Ảnh đơn lẻ (${sharp?.toFixed(1) ?? '—'}/10 · ${p.exposureNote || 'Đủ sáng'})`;
            }
          }
          if (applyAutoMarks) {
            if (role === 'blurry') {
              nextMark = 'blurry';
              nextLabel = '03_Anh_Mo_Can_Xem';
            } else {
              nextMark = 'keep';
              nextLabel = '01_Anh_Dep_Giu_Lai';
            }
          }
        }

        return {
          ...p,
          groupId: grp?.id,
          duplicateOfId,
          duplicateOfName,
          similarityToBest,
          recommendedRole: role,
          aiReason: reason,
          mark: nextMark,
          folderLabel: nextLabel,
          syncedToDrive: applyAutoMarks ? false : p.syncedToDrive,
        };
      });
    },
    []
  );

  // Fast local perceptual hash + sharpness scan (works for BOTH local computer files and Drive thumbnails!)
  const handleRunLocalScan = async (): Promise<{
    photosSnapshot: DrivePhoto[];
    groupsSnapshot: SimilarityGroup[];
  } | null> => {
    if (photos.length === 0) return null;
    abortRef.current = false;
    setNotice(null);

    const workingPhotos = [...photos];
    const toHash = workingPhotos.filter((p) => !p.dHash);
    const totalToHash = toHash.length;

    if (totalToHash > 0) {
      setScanProgress({
        phase: 'hashing',
        current: 0,
        total: totalToHash,
        label: `Đang phân tích ảnh & chấm độ nét (0/${totalToHash})...`,
      });

      const concurrency = activeFolder?.source === 'local' ? 6 : 8;
      let done = 0;

      for (let i = 0; i < totalToHash; i += concurrency) {
        if (abortRef.current) {
          setPhotos([...workingPhotos]);
          const partialGroups = applyClustering(
            workingPhotos,
            sensitivityToThreshold(sensitivity),
            burstWindowSec
          );
          setScanProgress({ phase: 'idle', current: 0, total: 0, label: '' });
          setNotice({
            type: 'info',
            text: `Đã tạm dừng ở ${done.toLocaleString('vi-VN')}/${totalToHash.toLocaleString('vi-VN')} ảnh (${partialGroups.length} nhóm tạm thời). Nhấn "Quét tiếp" để tiếp tục.`,
          });
          return null;
        }

        const batch = toHash.slice(i, i + concurrency);
        await Promise.all(
          batch.map(async (item) => {
            const feats = await computePhotoFeatures(
              item.id,
              token,
              item.imageMediaMetadata?.width,
              item.imageMediaMetadata?.height,
              item.captureMs,
              item.localFile
            );
            done++;
            if (feats) {
              const targetIdx = workingPhotos.findIndex((wp) => wp.id === item.id);
              if (targetIdx >= 0) {
                const existing = workingPhotos[targetIdx];
                workingPhotos[targetIdx] = {
                  ...existing,
                  dHash: feats.dHash,
                  dHashHi: feats.dHashHi,
                  dHashLo: feats.dHashLo,
                  aHashHi: feats.aHashHi,
                  aHashLo: feats.aHashLo,
                  colorHist: feats.colorHist,
                  localGrid: feats.localGrid,
                  localGridW: feats.localGridW,
                  localGridH: feats.localGridH,
                  localChroma: feats.localChroma,
                  localChromaW: feats.localChromaW,
                  localChromaH: feats.localChromaH,
                  aspectRatio: feats.aspectRatio,
                  sharpnessScore: feats.sharpnessScore,
                  exposureNote: feats.exposureNote,
                  focusNote: feats.focusNote,
                  imageMediaMetadata:
                    feats.width && feats.height
                      ? {
                          ...existing.imageMediaMetadata,
                          width: existing.imageMediaMetadata?.width || feats.width,
                          height: existing.imageMediaMetadata?.height || feats.height,
                        }
                      : existing.imageMediaMetadata,
                  tags: Array.from(new Set([...existing.tags, ...feats.localTags])).slice(0, 8),
                };
              }
            }
          })
        );

        if (done % 40 === 0 || done === totalToHash) {
          setPhotos([...workingPhotos]);
        }
        setScanProgress({
          phase: 'hashing',
          current: done,
          total: totalToHash,
          label: `Đang phân tích & chấm độ nét (${done.toLocaleString('vi-VN')}/${totalToHash.toLocaleString('vi-VN')} ảnh)...`,
        });
      }
    }

    setScanProgress({
      phase: 'clustering',
      current: 1,
      total: 1,
      label: 'Đang gom nhóm trùng lặp & chọn ảnh OK nhất...',
    });

    const newGroups = applyClustering(
      workingPhotos,
      sensitivityToThreshold(sensitivity),
      burstWindowSec
    );
    let finalGroups = newGroups;
    let enriched = enrichPhotosWithGroups(workingPhotos, newGroups, true);
    let aiVerifiedGroupCount = 0;
    let aiSplitUniqueCount = 0;

    // Optional automatic semantic verification of candidate duplicate groups (chủ thể / bối cảnh / nội dung)
    // Only runs when local 3-layer scan actually found candidate groups and Gemini API is configured.
    if (newGroups.length > 0 && !abortRef.current) {
      let geminiReady = false;
      try {
        const healthRes = await fetch('/api/health');
        if (healthRes.ok) {
          const health = (await healthRes.json()) as { geminiConfigured?: boolean };
          geminiReady = Boolean(health.geminiConfigured);
        }
      } catch {
        geminiReady = false;
      }

      if (geminiReady && !abortRef.current) {
        const MAX_AI_GROUPS = 40;
        const candidateGroups = newGroups.slice(0, MAX_AI_GROUPS);
        const uncheckedGroups = newGroups.slice(MAX_AI_GROUPS);
        const photoMap = new Map(enriched.map((p) => [p.id, p]));
        const verifiedGroups: SimilarityGroup[] = [];
        let stopAi = false;
        let aiDone = 0;

        setScanProgress({
          phase: 'ai-groups',
          current: 0,
          total: candidateGroups.length,
          label: `Đang đối chiếu chủ thể, bối cảnh & nội dung (0/${candidateGroups.length} nhóm)...`,
        });

        interface AiGroupApiResponse {
          subGroups?: Array<{
            subGroupId: number;
            title: string;
            summary: string;
            subject?: string;
            setting?: string;
            content?: string;
          }>;
          photos?: Array<{
            id: string;
            subGroupId: number;
            differsIn?: 'none' | 'subject' | 'setting' | 'content' | 'multiple';
            sharpnessScore?: number;
            exposureNote?: string;
            focusNote?: string;
            recommendedRole?: 'best' | 'similar' | 'blurry' | 'unique';
            reason?: string;
            tags?: string[];
          }>;
          error?: string;
          fatal?: boolean;
        }

        const analyzeOneGroup = async (group: SimilarityGroup): Promise<SimilarityGroup[]> => {
          const members = group.photoIds
            .map((id) => photoMap.get(id))
            .filter((p): p is DrivePhoto => Boolean(p));
          if (members.length < 2) return [];

          const anchor = pickBestPhotoInGroup(members) || members[0];
          const sendMembers =
            members.length <= 8
              ? members
              : [anchor, ...members.filter((m) => m.id !== anchor.id).slice(0, 7)];
          const sentIdSet = new Set(sendMembers.map((m) => m.id));
          const extraMembers = members.filter((m) => !sentIdSet.has(m.id));

          const payloads = await Promise.all(
            sendMembers.map(async (m) => {
              const dataUrl = await fetchAiThumbnailDataUrl(m.id, token, 512, m.localFile);
              if (!dataUrl) return null;
              return {
                id: m.id,
                name: m.name,
                captureTime: m.captureLabel || undefined,
                dataUrl,
              };
            })
          );
          const validPayloads = payloads.filter(
            (item): item is NonNullable<typeof item> => item !== null
          );
          if (validPayloads.length < 2) return [group];

          const res = await fetch('/api/ai/analyze-group', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ photos: validPayloads }),
          });
          const data = (await res.json()) as AiGroupApiResponse;
          if (!res.ok) {
            if (data.fatal || res.status === 403 || res.status === 429) {
              stopAi = true;
            }
            return [group];
          }

          aiVerifiedGroupCount++;
          const aiPhotos = Array.isArray(data.photos) ? data.photos : [];
          const aiSubGroups = Array.isArray(data.subGroups) ? data.subGroups : [];
          const subMetaMap = new Map(aiSubGroups.map((sg) => [sg.subGroupId, sg]));

          const bucketMap = new Map<number, DrivePhoto[]>();
          const handledIds = new Set<string>();

          for (const ap of aiPhotos) {
            const target = photoMap.get(ap.id);
            if (!target) continue;
            handledIds.add(ap.id);
            const updated: DrivePhoto = {
              ...target,
              aiAnalyzed: true,
              sharpnessScore:
                typeof ap.sharpnessScore === 'number'
                  ? Math.round(Math.max(1, Math.min(10, ap.sharpnessScore)) * 10) / 10
                  : target.sharpnessScore,
              exposureNote: ap.exposureNote || target.exposureNote,
              focusNote: ap.focusNote || target.focusNote,
              recommendedRole: ap.recommendedRole || target.recommendedRole,
              aiReason: ap.reason || target.aiReason,
              differsIn: ap.differsIn || 'none',
              tags: Array.from(
                new Set([
                  ...target.tags,
                  ...(Array.isArray(ap.tags) ? ap.tags.slice(0, 5) : []),
                ])
              ).slice(0, 10),
            };
            photoMap.set(ap.id, updated);
            const list = bucketMap.get(ap.subGroupId) || [];
            list.push(updated);
            bucketMap.set(ap.subGroupId, list);
          }

          // Any photos beyond 8 remain conservatively kept in their original candidate bucket only if AI confirmed anchor matches at least one photo
          const outGroups: SimilarityGroup[] = [];
          for (const [sgId, sgPhotos] of bucketMap.entries()) {
            const sgMeta = subMetaMap.get(sgId);
            if (sgPhotos.length < 2) {
              aiSplitUniqueCount += sgPhotos.length;
              for (const solo of sgPhotos) {
                const isBlurrySolo =
                  solo.recommendedRole === 'blurry' ||
                  (solo.sharpnessScore !== undefined && solo.sharpnessScore < 3.6);
                photoMap.set(solo.id, {
                  ...solo,
                  groupId: undefined,
                  duplicateOfId: undefined,
                  duplicateOfName: undefined,
                  similarityToBest: undefined,
                  recommendedRole: isBlurrySolo ? 'blurry' : 'unique',
                  mark: isBlurrySolo ? 'blurry' : 'keep',
                  folderLabel: isBlurrySolo ? '03_Anh_Mo_Can_Xem' : '01_Anh_Dep_Giu_Lai',
                });
              }
              continue;
            }
            const best = pickBestPhotoInGroup(sgPhotos) || sgPhotos[0];
            const sims = sgPhotos
              .filter((m) => m.id !== best.id)
              .map((m) => computeVisualSimilarity(m, best));
            const firstMs = Math.min(...sgPhotos.map((m) => m.captureMs || 0).filter(Boolean), 0) || sgPhotos[0].captureMs || 0;
            const lastMs = Math.max(...sgPhotos.map((m) => m.captureMs || 0), firstMs);
            const rangeText = formatTimeRange(firstMs, lastMs);
            outGroups.push({
              id: `${group.id}-ai-${sgId}`,
              title: sgMeta?.title
                ? `${sgMeta.title}${rangeText ? ` · ${rangeText}` : ''}`
                : group.title,
              summary: sgMeta?.summary || `${sgPhotos.length} ảnh trùng chủ thể, bối cảnh & nội dung`,
              subject: sgMeta?.subject,
              setting: sgMeta?.setting,
              content: sgMeta?.content,
              photoIds: sgPhotos.map((m) => m.id),
              source: 'ai',
              avgSimilarity:
                sims.length > 0
                  ? Math.round(sims.reduce((s, v) => s + v, 0) / sims.length)
                  : undefined,
              maxSimilarity: sims.length > 0 ? Math.max(...sims) : undefined,
              anchorPhotoId: best.id,
              firstCaptureMs: firstMs,
              lastCaptureMs: lastMs,
            });
          }

          // Re-attach any unreturned extra members (>8) only if an AI group still survived
          for (const extra of extraMembers) {
            if (!handledIds.has(extra.id) && outGroups.length > 0) {
              outGroups[0].photoIds.push(extra.id);
            }
          }

          return outGroups;
        };

        const aiConcurrency = 2;
        for (let i = 0; i < candidateGroups.length; i += aiConcurrency) {
          if (abortRef.current || stopAi) {
            verifiedGroups.push(...candidateGroups.slice(i));
            break;
          }
          const batch = candidateGroups.slice(i, i + aiConcurrency);
          const batchResults = await Promise.all(
            batch.map(async (g) => {
              try {
                return await analyzeOneGroup(g);
              } catch {
                return [g];
              }
            })
          );
          for (const resGroups of batchResults) {
            verifiedGroups.push(...resGroups);
          }
          aiDone += batch.length;
          setScanProgress({
            phase: 'ai-groups',
            current: Math.min(aiDone, candidateGroups.length),
            total: candidateGroups.length,
            label: `Đang đối chiếu chủ thể, bối cảnh & nội dung (${Math.min(aiDone, candidateGroups.length)}/${candidateGroups.length} nhóm)...`,
          });
        }

        finalGroups = [...verifiedGroups, ...uncheckedGroups].sort(
          (a, b) => (a.firstCaptureMs || 0) - (b.firstCaptureMs || 0)
        );
        const mergedPhotos = workingPhotos.map((p) => photoMap.get(p.id) || p);
        enriched = enrichPhotosWithGroups(mergedPhotos, finalGroups, true);
        setGroups(finalGroups);
      }
    }

    setPhotos(enriched);
    setTab(finalGroups.length > 0 ? 'groups' : 'keep');
    setVisibleGroupsCount(GROUPS_PAGE_SIZE);
    setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất lọc tự động' });

    const keepTotal = enriched.filter((p) => p.mark === 'keep').length;
    const dupTotal = enriched.filter((p) => p.mark === 'duplicate').length;
    const blurryTotal = enriched.filter((p) => p.mark === 'blurry').length;
    const aiDetail =
      aiVerifiedGroupCount > 0
        ? aiSplitUniqueCount > 0
          ? ` (AI đã tách riêng ${aiSplitUniqueCount} ảnh khác chủ thể/bối cảnh/nội dung)`
          : ` (đã đối chiếu AI chủ thể · bối cảnh · nội dung)`
        : '';
    setNotice({
      type: 'success',
      text: `Hoàn tất 1-Click: giữ ${keepTotal.toLocaleString('vi-VN')} ảnh OK nhất (gom ${finalGroups.length} nhóm trùng thật, ${dupTotal.toLocaleString('vi-VN')} ảnh trùng, ${blurryTotal.toLocaleString('vi-VN')} ảnh mờ)${aiDetail}.`,
      showQuickActions: true,
    });

    return { photosSnapshot: enriched, groupsSnapshot: finalGroups };
  };

  // Auto-run 1-click scan & filter immediately after opening a folder via "Mở & Tự lọc 1-Click"
  useEffect(() => {
    if (pendingAutoFilterRef.current && activeFolder && photos.length > 0 && !isLoadingPhotos) {
      pendingAutoFilterRef.current = false;
      void handleRunLocalScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFolder, photos.length, isLoadingPhotos]);

  // Safe copy of local selected/kept photos into a new organized folder on disk (with confirmation!)
  const handleCopyLocalToFolder = () => {
    if (!activeFolder || activeFolder.source !== 'local') return;
    const targets =
      selectedIds.size > 0
        ? photos.filter((p) => selectedIds.has(p.id))
        : photos.filter((p) => p.mark === 'keep');
    if (targets.length === 0) return;

    if (!supportsDirectoryPicker()) {
      setDownloadMode('selected');
      setNotice({
        type: 'info',
        text: 'Trình duyệt hiện tại không hỗ trợ ghi trực tiếp ra thư mục — đã mở hộp thoại tải gói ZIP đã chia sẵn thư mục.',
      });
      return;
    }

    const defaultOutputFolderName = `${activeFolder.name}_FramePick`;
    const estMb = targets.reduce((sum, p) => sum + p.size / (1024 * 1024), 0);

    setConfirmConfig({
      title: `Chép ${targets.length.toLocaleString('vi-VN')} ảnh sang thư mục mới?`,
      description:
        'Bạn có thể tuỳ chỉnh tên thư mục lọc bên dưới. Ở bước tiếp theo trình duyệt sẽ hỏi nơi lưu và chép ảnh theo từng nhãn.',
      inputLabel: 'Tên thư mục lọc',
      inputDefaultValue: defaultOutputFolderName,
      inputPlaceholder: defaultOutputFolderName,
      details: [
        `Số lượng ảnh: ${targets.length.toLocaleString('vi-VN')} ảnh (ước tính ~${estMb > 1024 ? `${(estMb / 1024).toFixed(1)} GB` : `${Math.round(estMb)} MB`})`,
        'An toàn tuyệt đối: chỉ sao chép — không xoá hay di chuyển ảnh gốc trên máy tính.',
      ],
      confirmLabel: 'Chọn nơi lưu & Chép ảnh',
      onConfirm: async (customFolderName) => {
        const finalFolderName = (customFolderName || '').trim() || defaultOutputFolderName;
        setConfirmConfig(null);
        abortRef.current = false;
        setScanProgress({
          phase: 'downloading',
          current: 0,
          total: targets.length,
          label: `Đang chuẩn bị chép ${targets.length.toLocaleString('vi-VN')} ảnh sang "${finalFolderName}"...`,
        });

        try {
          const result = await copyLocalPhotosToChosenDirectory({
            photos: targets,
            parentFolderLabel: finalFolderName,
            groupByLabel: true,
            shouldAbort: () => abortRef.current,
            onProgress: (done, total) => {
              setScanProgress({
                phase: 'downloading',
                current: done,
                total,
                label: `Đang chép sang thư mục mới (${done.toLocaleString('vi-VN')}/${total.toLocaleString('vi-VN')} ảnh)...`,
              });
            },
          });
          setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất chép ảnh' });
          setNotice({
            type: result.failed > 0 ? 'error' : 'success',
            text: result.aborted
              ? `Đã dừng sau khi chép ${result.copied.toLocaleString('vi-VN')} ảnh vào "${result.folderName}". Ảnh gốc giữ nguyên.`
              : result.failed > 0
                ? `Đã chép ${result.copied.toLocaleString('vi-VN')} ảnh (${result.failed} lỗi). Ảnh gốc giữ nguyên.`
                : `Đã chép xong ${result.copied.toLocaleString('vi-VN')} ảnh vào thư mục "${result.folderName}". Ảnh gốc giữ nguyên 100%.`,
          });
        } catch (err) {
          setScanProgress({ phase: 'idle', current: 0, total: 0, label: '' });
          const errName = (err as { name?: string })?.name;
          if (errName === 'AbortError') return;
          setDownloadMode('selected');
          setNotice({
            type: 'info',
            text: 'Không thể ghi trực tiếp vào ổ đĩa trong cửa sổ này — đã mở hộp thoại tải gói ZIP đã chia sẵn thư mục.',
          });
        }
      },
    });
  };

  const applyGroupSuggestionNow = useCallback(
    (group: SimilarityGroup) => {
      pushUndoSnapshot(`chốt nhóm "${group.title}"`);
      const idSet = new Set(group.photoIds);
      setPhotos((prev) => {
        const groupPhotos = prev.filter((p) => idSet.has(p.id));
        const bestId = pickBestPhotoInGroup(groupPhotos)?.id;

        return prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          if (p.id === bestId) {
            return { ...p, mark: 'keep', folderLabel: '01_Anh_Dep_Giu_Lai', syncedToDrive: false };
          }
          if (p.recommendedRole === 'blurry') {
            return { ...p, mark: 'blurry', folderLabel: '03_Anh_Mo_Can_Xem', syncedToDrive: false };
          }
          return { ...p, mark: 'duplicate', folderLabel: '02_Anh_Trung_Lap', syncedToDrive: false };
        });
      });
      setNotice({
        type: 'success',
        text: `Đã chốt ảnh OK nhất trong "${group.title}".`,
        showUndo: true,
      });
    },
    [pushUndoSnapshot]
  );

  const handleApplyGroupSuggestion = useCallback(
    (group: SimilarityGroup) => {
      applyGroupSuggestionNow(group);
    },
    [applyGroupSuggestionNow]
  );

  const handleKeepOnlyInGroup = useCallback(
    (groupId: string, keepPhotoId: string) => {
      const targetGroup = groupsRef.current.find((g) => g.id === groupId);
      if (!targetGroup) return;
      pushUndoSnapshot(`chọn ảnh giữ trong "${targetGroup.title}"`);
      const idSet = new Set(targetGroup.photoIds);

      setGroups((prevGroups) =>
        prevGroups.map((g) => (g.id === groupId ? { ...g, anchorPhotoId: keepPhotoId } : g))
      );

      setPhotos((prev) => {
        const keeper = prev.find((p) => p.id === keepPhotoId);
        return prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          if (p.id === keepPhotoId) {
            return {
              ...p,
              mark: 'keep',
              recommendedRole: 'best',
              duplicateOfId: undefined,
              duplicateOfName: undefined,
              similarityToBest: undefined,
              folderLabel: '01_Anh_Dep_Giu_Lai',
              syncedToDrive: false,
            };
          }
          const sim = keeper ? computeVisualSimilarity(p, keeper) : p.similarityToBest;
          return {
            ...p,
            mark: 'duplicate',
            recommendedRole: 'similar',
            duplicateOfId: keeper?.id,
            duplicateOfName: keeper?.name,
            similarityToBest: sim,
            folderLabel: '02_Anh_Trung_Lap',
            syncedToDrive: false,
          };
        });
      });
    },
    [pushUndoSnapshot]
  );

  const handleKeepAllInGroup = useCallback(
    (groupId: string) => {
      const targetGroup = groupsRef.current.find((g) => g.id === groupId);
      if (!targetGroup) return;
      pushUndoSnapshot(`tách nhóm "${targetGroup.title}"`);
      const idSet = new Set(targetGroup.photoIds);
      setGroups((prev) => prev.filter((g) => g.id !== groupId));
      setPhotos((prev) =>
        prev.map((p) => {
          if (!idSet.has(p.id)) return p;
          return {
            ...p,
            groupId: undefined,
            duplicateOfId: undefined,
            duplicateOfName: undefined,
            similarityToBest: undefined,
            recommendedRole: 'unique',
            mark: 'keep',
            folderLabel: '01_Anh_Dep_Giu_Lai',
            syncedToDrive: false,
          };
        })
      );
      setNotice({
        type: 'info',
        text: `Đã tách "${targetGroup.title}" và giữ toàn bộ ${targetGroup.photoIds.length} ảnh riêng biệt.`,
        showUndo: true,
      });
    },
    [pushUndoSnapshot]
  );

  const handleChangeSensitivity = useCallback(
    (nextPreset: SensitivityPreset, nextBurstSec: number) => {
      if (photosRef.current.length === 0) return;
      pushUndoSnapshot('đổi độ nhạy gom trùng');
      setSensitivity(nextPreset);
      setBurstWindowSec(nextBurstSec);
      const threshold = sensitivityToThreshold(nextPreset);
      const newGroups = applyClustering(photosRef.current, threshold, nextBurstSec);
      const enriched = enrichPhotosWithGroups(photosRef.current, newGroups, true);
      setPhotos(enriched);
      const keepTotal = enriched.filter((p) => p.mark === 'keep').length;
      const presetName =
        nextPreset === 'strict' ? 'Chặt' : nextPreset === 'relaxed' ? 'Mở rộng' : 'Cân bằng';
      setNotice({
        type: 'success',
        text: `Đã gom lại tức thì (${presetName} · ${nextBurstSec}s): ${newGroups.length} nhóm trùng, giữ ${keepTotal.toLocaleString('vi-VN')} ảnh OK.`,
        showUndo: true,
      });
    },
    [pushUndoSnapshot, applyClustering, enrichPhotosWithGroups]
  );

  const handleAutoPickAllGroups = useCallback(() => {
    if (groupsRef.current.length === 0) return;
    pushUndoSnapshot('chốt #1 tất cả nhóm');
    const enriched = enrichPhotosWithGroups(photosRef.current, groupsRef.current, true);
    setPhotos(enriched);
    const keepTotal = enriched.filter((p) => p.mark === 'keep').length;
    setNotice({
      type: 'success',
      text: `Đã chốt lại #1 cho toàn bộ ${groupsRef.current.length} nhóm (${keepTotal.toLocaleString('vi-VN')} ảnh giữ lại).`,
      showUndo: true,
    });
  }, [pushUndoSnapshot, enrichPhotosWithGroups]);

  const handleAutoSessionLabels = useCallback(
    (gapMinutes = 20) => {
      if (photosRef.current.length === 0) return;
      pushUndoSnapshot('tự chia nhãn theo buổi chụp');
      const sessionMap = assignSessionLabels(photosRef.current, gapMinutes);
      const uniqueSessions = new Set(sessionMap.values()).size;
      setPhotos((prev) =>
        prev.map((p) => ({
          ...p,
          folderLabel: sessionMap.get(p.id) || p.folderLabel,
          syncedToDrive: false,
        }))
      );
      setNotice({
        type: 'success',
        text: `Đã tự chia thành ${uniqueSessions} nhãn buổi chụp theo mốc thời gian (nghỉ ≥ ${gapMinutes} phút).`,
        showUndo: true,
      });
    },
    [pushUndoSnapshot]
  );

  const handleExportCsv = useCallback(() => {
    if (!activeFolder || photosRef.current.length === 0) return;
    exportPhotosCsv(photosRef.current, activeFolder.name);
    setNotice({
      type: 'success',
      text: `Đã xuất báo cáo CSV gồm ${photosRef.current.length.toLocaleString('vi-VN')} ảnh (độ nét, trạng thái, thẻ, liên kết).`,
    });
  }, [activeFolder]);

  const handleAiVerifyGroups = useCallback(
    async (targetGroups: SimilarityGroup[]) => {
      if (targetGroups.length === 0) return;
      abortRef.current = false;
      pushUndoSnapshot('đối chiếu AI các nhóm trùng');

      const targetGroupIds = new Set(targetGroups.map((g) => g.id));
      const photoMap = new Map(photosRef.current.map((p) => [p.id, p]));
      const verifiedOut: SimilarityGroup[] = [];
      let done = 0;
      let splitUnique = 0;
      let verifiedCount = 0;
      let fatalError: string | null = null;

      setScanProgress({
        phase: 'ai-groups',
        current: 0,
        total: targetGroups.length,
        label: `Đang gọi AI đối chiếu ${targetGroups.length} nhóm (0/${targetGroups.length})...`,
      });

      const verifyOne = async (group: SimilarityGroup): Promise<SimilarityGroup[]> => {
        const members = group.photoIds
          .map((id) => photoMap.get(id))
          .filter((p): p is DrivePhoto => Boolean(p));
        if (members.length < 2) return [];
        const anchor = pickBestPhotoInGroup(members) || members[0];
        const sendMembers =
          members.length <= 8
            ? members
            : [anchor, ...members.filter((m) => m.id !== anchor.id).slice(0, 7)];
        const sentSet = new Set(sendMembers.map((m) => m.id));
        const extraMembers = members.filter((m) => !sentSet.has(m.id));

        const payloads = await Promise.all(
          sendMembers.map(async (m) => {
            const dataUrl = await fetchAiThumbnailDataUrl(m.id, token, 512, m.localFile);
            if (!dataUrl) return null;
            return {
              id: m.id,
              name: m.name,
              captureTime: m.captureLabel || undefined,
              dataUrl,
            };
          })
        );
        const validPayloads = payloads.filter(
          (item): item is NonNullable<typeof item> => item !== null
        );
        if (validPayloads.length < 2) return [group];

        const res = await fetch('/api/ai/analyze-group', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photos: validPayloads }),
        });
        const data = (await res.json()) as {
          subGroups?: Array<{
            subGroupId: number;
            title: string;
            summary: string;
            subject?: string;
            setting?: string;
            content?: string;
          }>;
          photos?: Array<{
            id: string;
            subGroupId: number;
            differsIn?: 'none' | 'subject' | 'setting' | 'content' | 'multiple';
            sharpnessScore?: number;
            exposureNote?: string;
            focusNote?: string;
            recommendedRole?: RecommendedRole;
            reason?: string;
            tags?: string[];
          }>;
          error?: string;
          fatal?: boolean;
        };
        if (!res.ok) {
          if (data.fatal || res.status === 403 || res.status === 429) {
            fatalError = data.error || 'Không thể gọi Gemini AI.';
          }
          return [group];
        }

        verifiedCount++;
        const aiPhotos = Array.isArray(data.photos) ? data.photos : [];
        const aiSubGroups = Array.isArray(data.subGroups) ? data.subGroups : [];
        const subMetaMap = new Map(aiSubGroups.map((sg) => [sg.subGroupId, sg]));
        const bucketMap = new Map<number, DrivePhoto[]>();
        const handledIds = new Set<string>();

        for (const ap of aiPhotos) {
          const target = photoMap.get(ap.id);
          if (!target) continue;
          handledIds.add(ap.id);
          const updated: DrivePhoto = {
            ...target,
            aiAnalyzed: true,
            sharpnessScore:
              typeof ap.sharpnessScore === 'number'
                ? Math.round(Math.max(1, Math.min(10, ap.sharpnessScore)) * 10) / 10
                : target.sharpnessScore,
            exposureNote: ap.exposureNote || target.exposureNote,
            focusNote: ap.focusNote || target.focusNote,
            recommendedRole: ap.recommendedRole || target.recommendedRole,
            aiReason: ap.reason || target.aiReason,
            differsIn: ap.differsIn || 'none',
            tags: Array.from(
              new Set([
                ...target.tags,
                ...(Array.isArray(ap.tags) ? ap.tags.slice(0, 5) : []),
              ])
            ).slice(0, 10),
          };
          photoMap.set(ap.id, updated);
          const list = bucketMap.get(ap.subGroupId) || [];
          list.push(updated);
          bucketMap.set(ap.subGroupId, list);
        }

        const outGroups: SimilarityGroup[] = [];
        for (const [sgId, sgPhotos] of bucketMap.entries()) {
          const sgMeta = subMetaMap.get(sgId);
          if (sgPhotos.length < 2) {
            splitUnique += sgPhotos.length;
            for (const solo of sgPhotos) {
              const isBlurrySolo =
                solo.recommendedRole === 'blurry' ||
                (solo.sharpnessScore !== undefined && solo.sharpnessScore < 3.6);
              photoMap.set(solo.id, {
                ...solo,
                groupId: undefined,
                duplicateOfId: undefined,
                duplicateOfName: undefined,
                similarityToBest: undefined,
                recommendedRole: isBlurrySolo ? 'blurry' : 'unique',
                mark: isBlurrySolo ? 'blurry' : 'keep',
                folderLabel: isBlurrySolo ? '03_Anh_Mo_Can_Xem' : '01_Anh_Dep_Giu_Lai',
              });
            }
            continue;
          }
          const best = pickBestPhotoInGroup(sgPhotos) || sgPhotos[0];
          const sims = sgPhotos
            .filter((m) => m.id !== best.id)
            .map((m) => computeVisualSimilarity(m, best));
          const firstMs =
            Math.min(...sgPhotos.map((m) => m.captureMs || 0).filter(Boolean), 0) ||
            sgPhotos[0].captureMs ||
            0;
          const lastMs = Math.max(...sgPhotos.map((m) => m.captureMs || 0), firstMs);
          const rangeText = formatTimeRange(firstMs, lastMs);
          outGroups.push({
            id: `${group.id}-ai-${sgId}`,
            title: sgMeta?.title
              ? `${sgMeta.title}${rangeText ? ` · ${rangeText}` : ''}`
              : group.title,
            summary: sgMeta?.summary || `${sgPhotos.length} ảnh trùng chủ thể, bối cảnh & nội dung`,
            subject: sgMeta?.subject,
            setting: sgMeta?.setting,
            content: sgMeta?.content,
            photoIds: sgPhotos.map((m) => m.id),
            source: 'ai',
            avgSimilarity:
              sims.length > 0
                ? Math.round(sims.reduce((s, v) => s + v, 0) / sims.length)
                : undefined,
            maxSimilarity: sims.length > 0 ? Math.max(...sims) : undefined,
            anchorPhotoId: best.id,
            firstCaptureMs: firstMs,
            lastCaptureMs: lastMs,
          });
        }

        for (const extra of extraMembers) {
          if (!handledIds.has(extra.id) && outGroups.length > 0) {
            outGroups[0].photoIds.push(extra.id);
          }
        }
        return outGroups;
      };

      for (let i = 0; i < targetGroups.length; i += 2) {
        if (abortRef.current || fatalError) {
          verifiedOut.push(...targetGroups.slice(i));
          break;
        }
        const batch = targetGroups.slice(i, i + 2);
        const batchRes = await Promise.all(
          batch.map((g) => verifyOne(g).catch(() => [g]))
        );
        for (const list of batchRes) verifiedOut.push(...list);
        done += batch.length;
        setScanProgress({
          phase: 'ai-groups',
          current: Math.min(done, targetGroups.length),
          total: targetGroups.length,
          label: `Đang đối chiếu AI (${Math.min(done, targetGroups.length)}/${targetGroups.length} nhóm)...`,
        });
      }

      const untouchedGroups = groupsRef.current.filter((g) => !targetGroupIds.has(g.id));
      const mergedGroups = [...untouchedGroups, ...verifiedOut].sort(
        (a, b) => (a.firstCaptureMs || 0) - (b.firstCaptureMs || 0)
      );
      const mergedPhotos = photosRef.current.map((p) => photoMap.get(p.id) || p);
      const enriched = enrichPhotosWithGroups(mergedPhotos, mergedGroups, false);
      setGroups(mergedGroups);
      setPhotos(enriched);
      setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất đối chiếu AI' });

      if (fatalError) {
        setNotice({ type: 'error', text: fatalError });
      } else {
        setNotice({
          type: 'success',
          text:
            splitUnique > 0
              ? `AI đã đối chiếu xong ${verifiedCount} nhóm và tách riêng ${splitUnique} ảnh không trùng.`
              : `AI đã đối chiếu xong ${verifiedCount} nhóm và cập nhật điểm nét/thẻ.`,
          showUndo: true,
        });
      }
    },
    [token, pushUndoSnapshot, enrichPhotosWithGroups]
  );

  const handleRunAiTagging = useCallback(
    async (targetPhotos: DrivePhoto[]) => {
      if (targetPhotos.length === 0) return;
      abortRef.current = false;
      const capped = targetPhotos.slice(0, 60);
      const photoMap = new Map(photosRef.current.map((p) => [p.id, p]));
      let taggedCount = 0;
      let done = 0;
      let fatalError: string | null = null;

      setScanProgress({
        phase: 'ai-tags',
        current: 0,
        total: capped.length,
        label: `Đang dùng AI gắn thẻ & soi nét (0/${capped.length} ảnh)...`,
      });

      const batchSize = 6;
      for (let i = 0; i < capped.length; i += batchSize) {
        if (abortRef.current || fatalError) break;
        const batch = capped.slice(i, i + batchSize);
        const payloads = await Promise.all(
          batch.map(async (m) => {
            const dataUrl = await fetchAiThumbnailDataUrl(m.id, token, 448, m.localFile);
            if (!dataUrl) return null;
            return { id: m.id, name: m.name, dataUrl };
          })
        );
        const validPayloads = payloads.filter(
          (item): item is NonNullable<typeof item> => item !== null
        );
        if (validPayloads.length > 0) {
          try {
            const res = await fetch('/api/ai/tag-photos', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ photos: validPayloads }),
            });
            const data = (await res.json()) as {
              photos?: Array<{
                id: string;
                sharpnessScore?: number;
                exposureNote?: string;
                focusNote?: string;
                recommendedRole?: RecommendedRole;
                reason?: string;
                tags?: string[];
              }>;
              error?: string;
              fatal?: boolean;
            };
            if (!res.ok) {
              if (data.fatal || res.status === 403 || res.status === 429) {
                fatalError = data.error || 'Không thể gọi Gemini AI gắn thẻ.';
              }
            } else if (Array.isArray(data.photos)) {
              for (const ap of data.photos) {
                const existing = photoMap.get(ap.id);
                if (!existing) continue;
                taggedCount++;
                photoMap.set(ap.id, {
                  ...existing,
                  aiAnalyzed: true,
                  sharpnessScore:
                    typeof ap.sharpnessScore === 'number'
                      ? Math.round(Math.max(1, Math.min(10, ap.sharpnessScore)) * 10) / 10
                      : existing.sharpnessScore,
                  exposureNote: ap.exposureNote || existing.exposureNote,
                  focusNote: ap.focusNote || existing.focusNote,
                  recommendedRole: ap.recommendedRole || existing.recommendedRole,
                  aiReason: ap.reason || existing.aiReason,
                  tags: Array.from(
                    new Set([
                      ...existing.tags,
                      ...(Array.isArray(ap.tags) ? ap.tags.slice(0, 6) : []),
                    ])
                  ).slice(0, 10),
                  syncedToDrive: false,
                });
              }
            }
          } catch {
            // Continue next batch
          }
        }
        done += batch.length;
        setPhotos((prev) => prev.map((p) => photoMap.get(p.id) || p));
        setScanProgress({
          phase: 'ai-tags',
          current: Math.min(done, capped.length),
          total: capped.length,
          label: `Đang dùng AI gắn thẻ & soi nét (${Math.min(done, capped.length)}/${capped.length} ảnh)...`,
        });
      }

      setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất gắn thẻ AI' });
      if (fatalError) {
        setNotice({ type: 'error', text: fatalError });
      } else {
        setNotice({
          type: 'success',
          text: `Đã gắn thẻ AI & chấm nét xong cho ${taggedCount.toLocaleString('vi-VN')} ảnh${targetPhotos.length > 60 ? ' (tối đa 60 ảnh mỗi lượt để giữ tốc độ)' : ''}.`,
        });
      }
    },
    [token]
  );

  // Organize into labeled Drive subfolders (STRICTLY copy/shortcut only — NEVER deletes or moves originals!)
  // Executes directly from OrganizeModal confirmation (single-step, zero double-modal friction)
  const handleOrganizeSubmit = async (req: OrganizeRequest) => {
    if (!activeFolder || !token) return;
    setOrganizeOpen(false);

    const customBuckets = new Map<string, DrivePhoto[]>();
    if (req.includeCustomLabels) {
      for (const p of photos) {
        if (!p.folderLabel) continue;
        const arr = customBuckets.get(p.folderLabel) || [];
        arr.push(p);
        customBuckets.set(p.folderLabel, arr);
      }
    }

    const keepPhotos = req.includeKeepFolder ? photos.filter((p) => p.mark === 'keep') : [];
    const flaggedPhotos = req.includeFlaggedFolder
      ? photos.filter((p) => p.mark === 'duplicate' || p.mark === 'blurry')
      : [];

    const allBuckets: Array<{ name: string; list: DrivePhoto[] }> = [];
    for (const [labelName, list] of customBuckets.entries()) {
      allBuckets.push({ name: labelName.replace(/[\\/:*?"<>|]+/g, '_'), list });
    }
    if (keepPhotos.length > 0) allBuckets.push({ name: '01_Anh_Dep_Giu_Lai', list: keepPhotos });
    if (flaggedPhotos.length > 0)
      allBuckets.push({ name: '02_Anh_Trung_Lap_Da_Loc', list: flaggedPhotos });

    const totalOps = allBuckets.reduce((sum, b) => sum + b.list.length, 0);
    if (totalOps === 0) return;

    abortRef.current = false;

    try {
      setScanProgress({
        phase: 'writing-drive',
        current: 0,
        total: totalOps,
        label: `Đang tạo thư mục "${req.folderName}"...`,
      });

      const rootFolder = await createDriveFolder(
        token,
        req.folderName,
        req.placeInsideSource ? activeFolder.id : undefined
      );

      let processed = 0;
      let failed = 0;
      let done = 0;
      const concurrency = 4;

      for (const bucket of allBuckets) {
        if (abortRef.current) break;
        const subFolder = await createDriveFolder(token, bucket.name, rootFolder.id);
        for (let i = 0; i < bucket.list.length; i += concurrency) {
          if (abortRef.current) break;
          const batch = bucket.list.slice(i, i + concurrency);
          await Promise.all(
            batch.map(async (p) => {
              try {
                await organizePhotoToFolder(
                  token,
                  p,
                  subFolder.id,
                  req.mode,
                  req.applyPrefix,
                  req.writeTags
                );
                processed++;
              } catch (err) {
                if (err instanceof DriveAuthError) throw err;
                failed++;
              } finally {
                done++;
              }
            })
          );
          setScanProgress({
            phase: 'writing-drive',
            current: done,
            total: totalOps,
            label: `Đang đưa ảnh vào "${bucket.name}" (${done.toLocaleString('vi-VN')}/${totalOps.toLocaleString('vi-VN')})...`,
          });
        }
      }

      setScanProgress({ phase: 'done', current: 1, total: 1, label: 'Hoàn tất gán nhãn thư mục' });
      setNotice({
        type: failed > 0 ? 'error' : 'success',
        text:
          failed > 0
            ? `Đã đưa ${processed} ảnh vào "${req.folderName}", có ${failed} ảnh lỗi quyền.`
            : `Hoàn tất gán nhãn ${processed.toLocaleString('vi-VN')} ảnh vào thư mục "${req.folderName}". Link gốc giữ nguyên 100%, không xoá ảnh nào.`,
        linkUrl: rootFolder.webViewLink,
        linkLabel: 'Mở thư mục vừa tạo',
      });
    } catch (err) {
      setScanProgress({ phase: 'idle', current: 0, total: 0, label: '' });
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
      } else {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Lỗi khi tạo thư mục nhãn trên Drive.',
        });
      }
    }
  };

  // Derived metrics & filters
  const stats = useMemo(() => {
    let keep = 0;
    let duplicate = 0;
    let blurry = 0;
    let aiCount = 0;
    let unsynced = 0;
    let labeledCount = 0;
    for (const p of photos) {
      if (p.mark === 'keep') keep++;
      else if (p.mark === 'duplicate') duplicate++;
      else if (p.mark === 'blurry') blurry++;
      if (p.aiAnalyzed) aiCount++;
      if (p.folderLabel) labeledCount++;
      if ((p.tags.length > 0 || p.folderLabel || p.mark !== 'unreviewed') && !p.syncedToDrive)
        unsynced++;
    }
    return { total: photos.length, keep, duplicate, blurry, aiCount, unsynced, labeledCount };
  }, [photos]);

  const customLabelSummaries = useMemo<LabelBucketSummary[]>(() => {
    const counts = new Map<string, number>();
    for (const p of photos) {
      if (p.folderLabel) {
        counts.set(p.folderLabel, (counts.get(p.folderLabel) || 0) + 1);
      }
    }
    return [...counts.entries()].map(([label, count]) => ({ label, count }));
  }, [photos]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of photos) {
      for (const t of p.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
  }, [photos]);

  const photoById = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);

  const ungroupedPhotos = useMemo(() => {
    const groupedIds = new Set(groups.flatMap((g) => g.photoIds));
    return photos.filter((p) => !groupedIds.has(p.id));
  }, [photos, groups]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedTag !== null ||
    filterStatus !== 'all' ||
    filterLabel !== 'all' ||
    filterQuality !== 'all' ||
    filterOrientation !== 'all' ||
    groupFilter !== 'all';

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedTag(null);
    setFilterStatus('all');
    setFilterLabel('all');
    setFilterQuality('all');
    setFilterOrientation('all');
    setGroupFilter('all');
  };

  const sortedAndFilteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = groups.filter((g) => {
      const members = g.photoIds
        .map((id) => photoById.get(id))
        .filter((p): p is DrivePhoto => Boolean(p));
      if (members.length < 2) return false;

      if (groupFilter === 'unreviewed' && !members.some((m) => m.mark === 'unreviewed')) {
        return false;
      }
      if (groupFilter === 'has-keep' && !members.some((m) => m.mark === 'keep')) {
        return false;
      }
      if (groupFilter === 'min3' && members.length < 3) {
        return false;
      }
      if (groupFilter === 'high-sim' && (g.avgSimilarity || 0) < 85) {
        return false;
      }

      if (selectedTag && !members.some((m) => m.tags.includes(selectedTag))) {
        return false;
      }
      if (filterLabel !== 'all' && !members.some((m) => m.folderLabel === filterLabel)) {
        return false;
      }
      if (filterStatus !== 'all' && !members.some((m) => m.mark === filterStatus)) {
        return false;
      }
      if (q) {
        const hay = `${g.title} ${members.map((m) => `${m.name} ${m.folderLabel || ''} ${m.tags.join(' ')}`).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (groupSort === 'time-asc') {
        return (a.firstCaptureMs || 0) - (b.firstCaptureMs || 0);
      }
      if (groupSort === 'time-desc') {
        return (b.firstCaptureMs || 0) - (a.firstCaptureMs || 0);
      }
      if (groupSort === 'size-desc') {
        return b.photoIds.length - a.photoIds.length || (a.firstCaptureMs || 0) - (b.firstCaptureMs || 0);
      }
      // sim-desc
      return (b.avgSimilarity || 0) - (a.avgSimilarity || 0) || b.photoIds.length - a.photoIds.length;
    });

    return list;
  }, [groups, photoById, groupFilter, groupSort, selectedTag, filterLabel, filterStatus, searchQuery]);

  const filteredPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = photos.filter((p) => {
      if (tab === 'keep' && p.mark !== 'keep') return false;
      if (tab === 'flagged' && p.mark !== 'duplicate' && p.mark !== 'blurry') return false;
      if (filterStatus !== 'all' && p.mark !== filterStatus) return false;
      if (filterLabel !== 'all' && p.folderLabel !== filterLabel) return false;
      if (selectedTag && !p.tags.includes(selectedTag)) return false;
      if (filterQuality === 'sharp' && (p.sharpnessScore ?? 0) < 7) return false;
      if (filterQuality === 'blurry' && (p.sharpnessScore ?? 10) >= 4) return false;
      if (
        (filterQuality === 'Đủ sáng' ||
          filterQuality === 'Thiếu sáng' ||
          filterQuality === 'Cháy sáng') &&
        p.exposureNote !== filterQuality
      ) {
        return false;
      }
      if (filterOrientation !== 'all') {
        const w = p.imageMediaMetadata?.width;
        const h = p.imageMediaMetadata?.height;
        const ori =
          w && h
            ? w / h > 1.12
              ? 'Ảnh ngang'
              : w / h < 0.89
                ? 'Ảnh dọc'
                : 'Ảnh vuông'
            : p.tags.find((t) => t === 'Ảnh ngang' || t === 'Ảnh dọc');
        if (ori !== filterOrientation) return false;
      }
      if (q) {
        const hay =
          `${p.name} ${p.duplicateOfName || ''} ${p.folderPath || ''} ${p.folderLabel || ''} ${p.tags.join(' ')} ${p.aiReason || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (photoSort === 'time-asc') return (a.captureMs || 0) - (b.captureMs || 0) || a.name.localeCompare(b.name);
      if (photoSort === 'time-desc') return (b.captureMs || 0) - (a.captureMs || 0) || b.name.localeCompare(a.name);
      if (photoSort === 'sharp-desc') return (b.sharpnessScore ?? -1) - (a.sharpnessScore ?? -1);
      if (photoSort === 'sharp-asc') return (a.sharpnessScore ?? 99) - (b.sharpnessScore ?? 99);
      if (photoSort === 'sim-desc') return (b.similarityToBest ?? -1) - (a.similarityToBest ?? -1);
      if (photoSort === 'size-desc') return (b.size || 0) - (a.size || 0);
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [
    photos,
    tab,
    selectedTag,
    searchQuery,
    filterStatus,
    filterLabel,
    filterQuality,
    filterOrientation,
    photoSort,
  ]);

  const isBusy =
    scanProgress.phase === 'hashing' ||
    scanProgress.phase === 'clustering' ||
    scanProgress.phase === 'ai-groups' ||
    scanProgress.phase === 'ai-tags' ||
    scanProgress.phase === 'writing-drive' ||
    scanProgress.phase === 'downloading';

  const visibleGroups = sortedAndFilteredGroups.slice(0, visibleGroupsCount);
  const visibleStandalone = ungroupedPhotos.slice(0, visibleStandaloneCount);
  const visibleGridPhotos = filteredPhotos.slice(0, visibleGridCount);

  const navigablePhotoIds = useMemo(() => {
    if (tab !== 'groups') {
      return visibleGridPhotos.map((p) => p.id);
    }
    const ids: string[] = [];
    for (const group of visibleGroups) {
      const rawPhotos = group.photoIds
        .map((id) => photoById.get(id))
        .filter((p): p is DrivePhoto => Boolean(p));
      if (rawPhotos.length === 0) continue;
      const bestPhoto =
        (group.anchorPhotoId ? photoById.get(group.anchorPhotoId) : undefined) ||
        pickBestPhotoInGroup(rawPhotos);
      const sorted = [...rawPhotos].sort((a, b) => {
        if (bestPhoto && a.id === bestPhoto.id) return -1;
        if (bestPhoto && b.id === bestPhoto.id) return 1;
        const simDiff = (b.similarityToBest ?? 0) - (a.similarityToBest ?? 0);
        if (simDiff !== 0) return simDiff;
        return (a.captureMs || 0) - (b.captureMs || 0);
      });
      for (const p of sorted) ids.push(p.id);
    }
    for (const p of visibleStandalone) ids.push(p.id);
    return ids;
  }, [tab, visibleGroups, visibleStandalone, visibleGridPhotos, photoById]);

  navigablePhotoIdsRef.current = navigablePhotoIds;

  const unverifiedGroups = useMemo(
    () => groups.filter((g) => g.source !== 'ai'),
    [groups]
  );

  const untaggedKeepPhotos = useMemo(
    () => photos.filter((p) => p.mark === 'keep' && !p.aiAnalyzed),
    [photos]
  );

  const gridColsClass =
    gridDensity === 'large'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4'
      : gridDensity === 'compact'
        ? 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5'
        : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5';

  const openGroupInCompare = useCallback(
    (group: SimilarityGroup) => {
      const rawPhotos = group.photoIds
        .map((id) => photoById.get(id))
        .filter((p): p is DrivePhoto => Boolean(p));
      if (rawPhotos.length === 0) return;
      const bestPhoto =
        (group.anchorPhotoId ? photoById.get(group.anchorPhotoId) : undefined) ||
        pickBestPhotoInGroup(rawPhotos);
      const sorted = [...rawPhotos].sort((a, b) => {
        if (bestPhoto && a.id === bestPhoto.id) return -1;
        if (bestPhoto && b.id === bestPhoto.id) return 1;
        const simDiff = (b.similarityToBest ?? 0) - (a.similarityToBest ?? 0);
        if (simDiff !== 0) return simDiff;
        return (a.captureMs || 0) - (b.captureMs || 0);
      });
      const firstCompareId = sorted.find((p) => p.id !== bestPhoto?.id)?.id || sorted[0].id;
      setCompareState({
        photoId: firstCompareId,
        referenceId: bestPhoto?.id || null,
        scopeIds: sorted.map((p) => p.id),
        groupId: group.id,
      });
    },
    [photoById]
  );

  const handleStartGroupTriage = useCallback(() => {
    if (sortedAndFilteredGroups.length === 0) return;
    const firstUnreviewed = sortedAndFilteredGroups.find((g) =>
      g.photoIds.some((id) => photoById.get(id)?.mark === 'unreviewed')
    );
    openGroupInCompare(firstUnreviewed || sortedAndFilteredGroups[0]);
  }, [sortedAndFilteredGroups, photoById, openGroupInCompare]);

  const activeCompareGroupIdx = useMemo(() => {
    if (!compareState?.groupId) return -1;
    return sortedAndFilteredGroups.findIndex((g) => g.id === compareState.groupId);
  }, [compareState?.groupId, sortedAndFilteredGroups]);

  const activeCompareGroupInfo = useMemo(() => {
    if (activeCompareGroupIdx < 0) return null;
    const grp = sortedAndFilteredGroups[activeCompareGroupIdx];
    if (!grp) return null;
    return {
      title: grp.title,
      index: activeCompareGroupIdx,
      total: sortedAndFilteredGroups.length,
    };
  }, [activeCompareGroupIdx, sortedAndFilteredGroups]);

  const handleComparePrevGroup = useCallback(() => {
    if (activeCompareGroupIdx <= 0) return;
    const prevGrp = sortedAndFilteredGroups[activeCompareGroupIdx - 1];
    if (prevGrp) openGroupInCompare(prevGrp);
  }, [activeCompareGroupIdx, sortedAndFilteredGroups, openGroupInCompare]);

  const handleCompareNextGroup = useCallback(() => {
    if (activeCompareGroupIdx < 0 || activeCompareGroupIdx >= sortedAndFilteredGroups.length - 1) {
      return;
    }
    const nextGrp = sortedAndFilteredGroups[activeCompareGroupIdx + 1];
    if (nextGrp) openGroupInCompare(nextGrp);
  }, [activeCompareGroupIdx, sortedAndFilteredGroups, openGroupInCompare]);

  const handleCompareKeepAllInGroup = useCallback(() => {
    if (!compareState?.groupId) return;
    const currentId = compareState.groupId;
    const nextCandidate =
      activeCompareGroupIdx >= 0
        ? sortedAndFilteredGroups[activeCompareGroupIdx + 1] ||
          sortedAndFilteredGroups[activeCompareGroupIdx - 1] ||
          null
        : null;
    handleKeepAllInGroup(currentId);
    if (nextCandidate && nextCandidate.id !== currentId) {
      openGroupInCompare(nextCandidate);
    } else {
      setCompareState(null);
    }
  }, [
    compareState?.groupId,
    activeCompareGroupIdx,
    sortedAndFilteredGroups,
    handleKeepAllInGroup,
    openGroupInCompare,
  ]);

  const cycleGridDensity = () => {
    setGridDensity((prev) =>
      prev === 'comfortable' ? 'compact' : prev === 'compact' ? 'large' : 'comfortable'
    );
  };

  const scrollToPhotoCard = useCallback((photoId: string) => {
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-photo-id="${CSS.escape(photoId)}"]`
      );
      if (el) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }, []);

  useEffect(() => {
    if (!activeFolder || photos.length === 0) return;
    if (compareState || organizeOpen || downloadMode || confirmConfig || reauthNeeded) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (shortcutsOpen) {
        if (e.key === 'Escape') {
          setShortcutsOpen(false);
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (focusedPhotoId) {
          setFocusedPhotoId(null);
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        }
        return;
      }

      if (navigablePhotoIds.length === 0) return;

      const currentIdx = focusedPhotoId ? navigablePhotoIds.indexOf(focusedPhotoId) : -1;

      const moveFocusTo = (nextId: string) => {
        setFocusedPhotoId(nextId);
        scrollToPhotoCard(nextId);
      };

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        if (currentIdx === -1) {
          moveFocusTo(navigablePhotoIds[0]);
          return;
        }
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(navigablePhotoIds.length - 1, currentIdx + delta));
        moveFocusTo(navigablePhotoIds[nextIdx]);
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentIdx === -1) {
          moveFocusTo(navigablePhotoIds[0]);
          return;
        }
        const currentEl = document.querySelector<HTMLElement>(
          `[data-photo-id="${CSS.escape(navigablePhotoIds[currentIdx])}"]`
        );
        if (currentEl) {
          const curRect = currentEl.getBoundingClientRect();
          const curX = curRect.left + curRect.width / 2;
          const curY = curRect.top + curRect.height / 2;
          const goingDown = e.key === 'ArrowDown';

          let bestCandidateId: string | null = null;
          let bestRowScore = Infinity;

          for (const candidateId of navigablePhotoIds) {
            if (candidateId === navigablePhotoIds[currentIdx]) continue;
            const el = document.querySelector<HTMLElement>(
              `[data-photo-id="${CSS.escape(candidateId)}"]`
            );
            if (!el) continue;
            const r = el.getBoundingClientRect();
            const dy = r.top + r.height / 2 - curY;
            if (goingDown ? dy <= curRect.height * 0.35 : dy >= -curRect.height * 0.35) continue;
            const absDy = Math.abs(dy);
            const absDx = Math.abs(r.left + r.width / 2 - curX);
            // Prioritize the nearest row vertically, then closest column horizontally
            const score = absDy * 10 + absDx;
            if (score < bestRowScore) {
              bestRowScore = score;
              bestCandidateId = candidateId;
            }
          }

          if (bestCandidateId) {
            moveFocusTo(bestCandidateId);
          }
          return;
        }

        const w = window.innerWidth;
        const cols = w >= 1280 ? 5 : w >= 1024 ? 4 : w >= 640 ? 3 : 2;
        const nextIdx = Math.max(
          0,
          Math.min(navigablePhotoIds.length - 1, currentIdx + (e.key === 'ArrowDown' ? cols : -cols))
        );
        moveFocusTo(navigablePhotoIds[nextIdx]);
        return;
      }

      const keyLower = e.key.toLowerCase();
      const isInteractiveButton = tag === 'BUTTON' || tag === 'A';

      if ((e.key === ' ' && !isInteractiveButton) || keyLower === 'x') {
        e.preventDefault();
        const targetId = currentIdx >= 0 ? navigablePhotoIds[currentIdx] : navigablePhotoIds[0];
        handleToggleSelect(targetId, e.shiftKey);
        scrollToPhotoCard(targetId);
        return;
      }

      if (e.key === 'Enter' && !isInteractiveButton && currentIdx >= 0) {
        const activePhoto = photoById.get(navigablePhotoIds[currentIdx]);
        if (!activePhoto) return;
        e.preventDefault();
        const grp = activePhoto.groupId ? groups.find((g) => g.id === activePhoto.groupId) : undefined;
        const scopeIds = grp
          ? grp.photoIds
          : tab === 'groups'
            ? ungroupedPhotos.slice(0, 500).map((up) => up.id)
            : filteredPhotos.slice(0, 500).map((fp) => fp.id);
        const refId =
          grp?.anchorPhotoId && grp.anchorPhotoId !== activePhoto.id
            ? grp.anchorPhotoId
            : activePhoto.duplicateOfId || null;
        setCompareState({
          photoId: activePhoto.id,
          referenceId: refId,
          scopeIds,
          groupId: grp?.id,
        });
        return;
      }

      if (currentIdx === -1) return;
      const focusedPhoto = photoById.get(navigablePhotoIds[currentIdx]);
      if (!focusedPhoto) return;

      if (keyLower === 'p') {
        e.preventDefault();
        handleMark(focusedPhoto.id, focusedPhoto.mark === 'keep' ? 'unreviewed' : 'keep');
      } else if (keyLower === 'd') {
        e.preventDefault();
        handleMark(focusedPhoto.id, focusedPhoto.mark === 'duplicate' ? 'unreviewed' : 'duplicate');
      } else if (keyLower === 'b') {
        e.preventDefault();
        handleMark(focusedPhoto.id, focusedPhoto.mark === 'blurry' ? 'unreviewed' : 'blurry');
      } else if (keyLower === 'g' && focusedPhoto.groupId) {
        e.preventDefault();
        handleKeepOnlyInGroup(focusedPhoto.groupId, focusedPhoto.id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeFolder,
    photos.length,
    compareState,
    organizeOpen,
    downloadMode,
    confirmConfig,
    reauthNeeded,
    shortcutsOpen,
    undoStack.length,
    focusedPhotoId,
    selectedIds.size,
    navigablePhotoIds,
    photoById,
    groups,
    tab,
    ungroupedPhotos,
    filteredPhotos,
    handleToggleSelect,
    handleMark,
    handleKeepOnlyInGroup,
    handleUndo,
    scrollToPhotoCard,
  ]);


  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F4F4F6] flex flex-col">
      {/* Top Bar Contract: strictly 3 zones, 1-line */}
      <header className="sticky top-0 z-30 h-16 bg-[#0C0D10]/95 backdrop-blur-sm border-b border-[#1E2127] px-5 md:px-8 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={handleCloseActiveFolder}
          className="font-display text-lg font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap shrink-0 cursor-pointer hover:text-[#F2B705] transition-colors"
        >
          FramePick
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm">
          {activeFolder ? (
            <>
              <button
                type="button"
                onClick={() => setTab('groups')}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-baseline gap-1.5 ${
                  tab === 'groups'
                    ? 'text-[#F2B705] font-medium'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <span>Nhóm tương đồng</span>
                <span className="font-mono tabular-nums text-[11px] opacity-70">
                  {groups.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTab('all')}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-baseline gap-1.5 ${
                  tab === 'all'
                    ? 'text-[#F2B705] font-medium'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <span>Tất cả ảnh</span>
                <span className="font-mono tabular-nums text-[11px] opacity-70">
                  {stats.total.toLocaleString('vi-VN')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTab('keep')}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-baseline gap-1.5 ${
                  tab === 'keep'
                    ? 'text-[#34D399] font-medium'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <span>Giữ lại</span>
                <span className="font-mono tabular-nums text-[11px] opacity-70">
                  {stats.keep.toLocaleString('vi-VN')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTab('flagged')}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-baseline gap-1.5 ${
                  tab === 'flagged'
                    ? 'text-[#F2B705] font-medium'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <span>Đã lọc trùng</span>
                <span className="font-mono tabular-nums text-[11px] opacity-70">
                  {(stats.duplicate + stats.blurry).toLocaleString('vi-VN')}
                </span>
              </button>
            </>
          ) : (
            <span className="text-[#8E95A2] whitespace-nowrap shrink-0">
              Chọn thư mục máy tính hoặc Google Drive
            </span>
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {!user && onRequestGoogleSignIn && (
            <button
              type="button"
              onClick={onRequestGoogleSignIn}
              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Kết nối Drive
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (activeFolder && (isBusy || hashedCount > 0)) {
                setConfirmConfig({
                  title: user ? 'Đăng xuất khỏi phiên làm việc?' : 'Quay về trang đầu?',
                  description:
                    'Mọi kết quả lọc chưa lưu trong phiên này sẽ bị đóng lại. Ảnh gốc của bạn vẫn an toàn 100%.',
                  details: ['Nhấn Huỷ nếu bạn muốn tải hoặc lưu ảnh OK trước.'],
                  confirmLabel: user ? 'Đăng xuất' : 'Về trang đầu',
                  danger: true,
                  onConfirm: async () => {
                    setConfirmConfig(null);
                    abortRef.current = true;
                    revokeLocalPhotoUrls(photosRef.current);
                    onSignOut();
                  },
                });
                return;
              }
              revokeLocalPhotoUrls(photosRef.current);
              onSignOut();
            }}
            className="px-3 py-1.5 rounded-md text-xs font-medium text-[#A1A7B3] hover:text-[#F4F4F6] hover:bg-[#191C22] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all active:scale-[0.98]"
          >
            <LogOut className="w-3.5 h-3.5" />
            {user ? 'Đăng xuất' : 'Trang đầu'}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 w-full max-w-[1380px] mx-auto px-5 md:px-8 py-8 flex flex-col gap-6 ${
          selectedIds.size > 0 ? 'pb-28' : ''
        }`}
      >
        {!activeFolder ? (
          /* ===================== FOLDER PICKER VIEW ===================== */
          <div className="flex flex-col gap-7 max-w-4xl mx-auto w-full pt-4 animate-fp-fade">
            <div className="flex flex-col gap-2">
              <p className="text-xs text-[#9CA3AF]">
                {user
                  ? `Đã kết nối với ${user.email || user.displayName || 'tài khoản Google'}`
                  : 'Chế độ máy tính — xử lý trực tiếp trên trình duyệt, không cần đăng nhập'}
              </p>
              <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight text-[#F4F4F6] text-balance">
                Chọn thư mục ảnh trên máy tính hoặc dán link Google Drive
              </h1>
              <p className="text-sm text-[#9CA3AF] max-w-2xl leading-relaxed">
                Chỉ cần 1 nút để tự gom ảnh chụp liên tiếp, chấm độ nét & ánh sáng, chọn tấm OK
                nhất rồi xem trước và lưu sang thư mục riêng. Ảnh gốc luôn giữ nguyên 100%.
              </p>
            </div>

            {/* Local Computer Folder Picker + Drag & Drop */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isDraggingLocal) setIsDraggingLocal(true);
              }}
              onDragLeave={() => setIsDraggingLocal(false)}
              onDrop={handleLocalDrop}
              className={`rounded-xl border border-dashed p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors ${
                isDraggingLocal
                  ? 'border-[#F2B705] bg-[#F2B705]/10'
                  : 'border-[#2E3440] bg-[#121418]'
              }`}
            >
              <div className="flex items-start gap-3">
                <HardDrive className="w-5 h-5 text-[#F2B705] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F4F4F6]">
                    Thư mục trên máy tính (tốc độ nhanh, không tốn mạng)
                  </h2>
                  <p className="text-xs text-[#8E95A2] mt-0.5">
                    Chọn thư mục hoặc kéo thả cả thư mục ảnh vào đây — tự động lọc ngay khi mở.
                  </p>
                </div>
              </div>
              <div className="shrink-0 flex flex-wrap items-center gap-2">
                <input
                  ref={localFolderInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void openLocalFiles(Array.from(e.target.files), undefined, true);
                    }
                    e.target.value = '';
                  }}
                />
                <input
                  ref={localFilesInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void openLocalFiles(Array.from(e.target.files), undefined, true);
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isLoadingPhotos}
                  onClick={() => localFolderInputRef.current?.click()}
                  className="h-10 px-4 rounded-lg bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] font-semibold text-xs inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <HardDrive className="w-4 h-4" />
                  Mở thư mục & Tự lọc
                </button>
                <button
                  type="button"
                  disabled={isLoadingPhotos}
                  onClick={() => localFilesInputRef.current?.click()}
                  className="h-10 px-3.5 rounded-lg border border-[#2E3440] bg-[#181B22] hover:border-[#9CA3AF] text-[#E5E7EB] font-medium text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                >
                  Chọn nhiều ảnh
                </button>
              </div>
            </div>

            {/* Google Drive URL Input */}
            <div className="flex flex-col gap-3">
              <form
                onSubmit={(e) => handleOpenFromUrl(e, true)}
                className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center"
              >
                <div className="relative flex-1">
                  <FolderOpen className="w-4 h-4 text-[#7C8494] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={folderUrlInput}
                    onChange={(e) => setFolderUrlInput(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="w-full h-11 pl-10 pr-24 rounded-lg bg-[#14161A] border border-[#2C313C] text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F2B705]"
                  />
                  {folderUrlInput.trim() && extractFolderId(folderUrlInput) && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#34D399] pointer-events-none">
                      Link hợp lệ
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={isLoadingPhotos}
                  className="h-11 px-5 rounded-lg bg-[#1C2029] border border-[#3A3F4B] hover:border-[#F2B705] text-[#F4F4F6] font-semibold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
                >
                  {isLoadingPhotos ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Zap className="w-4 h-4 text-[#F2B705]" />
                  )}
                  {isLoadingPhotos ? 'Đang tải...' : user ? 'Mở Drive & Tự lọc' : 'Kết nối & Mở Drive'}
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-[#A1A7B3] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSubfolders}
                    onChange={(e) => setIncludeSubfolders(e.target.checked)}
                    className="accent-[#F2B705]"
                  />
                  Quét luôn cả thư mục con bên trong (tự bỏ qua thư mục đã lọc)
                </label>

                {isLoadingPhotos && loadStatusText && (
                  <span className="text-xs font-mono tabular-nums text-[#F2B705]">
                    {loadStatusText}
                  </span>
                )}
              </div>
            </div>

            {isLoadingPhotos && (
              <div className="rounded-xl border border-[#2C313C] bg-[#121418] p-5 flex flex-col gap-4 animate-fp-fade">
                <div className="flex items-center justify-between gap-4 text-xs">
                  <span className="text-[#F4F4F6] font-medium flex items-center gap-2.5">
                    <Loader2 className="w-4 h-4 text-[#F2B705] animate-spin shrink-0" />
                    {loadStatusText || 'Đang tải danh sách ảnh...'}
                  </span>
                  <span className="text-[#8E95A2] font-mono tabular-nums">Vui lòng chờ...</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#222630] overflow-hidden">
                  <div className="h-full w-2/3 rounded-full bg-[#F2B705] fp-progress-bar" />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="aspect-[4/3] rounded-lg fp-shimmer border border-[#1E222B]"
                    />
                  ))}
                </div>
              </div>
            )}

            {folderError && (
              <div
                role="alert"
                className="text-sm text-[#FCA5A5] bg-[#261416] border border-[#5B262A] rounded-lg px-4 py-3 flex items-center justify-between gap-4"
              >
                <span>{folderError}</span>
                {token && (
                  <button
                    type="button"
                    onClick={fetchFolders}
                    className="text-xs font-medium text-[#FECACA] underline shrink-0 cursor-pointer"
                  >
                    Thử lại
                  </button>
                )}
              </div>
            )}

            {/* Recent Google Drive folders (only when connected to Drive) */}
            {token && (
              <section className="flex flex-col gap-4 pt-4 border-t border-[#1E2127]">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                    Thư mục gần đây trên Drive của bạn
                  </h2>
                  <button
                    type="button"
                    onClick={fetchFolders}
                    disabled={isLoadingFolders}
                    className="text-xs text-[#9CA3AF] hover:text-[#F4F4F6] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFolders ? 'animate-spin' : ''}`} />
                    Làm mới
                  </button>
                </div>

                {isLoadingFolders ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="h-16 rounded-lg bg-[#14161A] border border-[#22252C] animate-pulse"
                      />
                    ))}
                  </div>
                ) : recentFolders.length === 0 ? (
                  <div className="rounded-lg border border-[#22252C] bg-[#121418] p-8 text-center text-sm text-[#8E95A2]">
                    Không tìm thấy thư mục nào gần đây. Bạn vẫn có thể dán trực tiếp link thư mục
                    được chia sẻ ở ô phía trên.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {recentFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        disabled={isLoadingPhotos}
                        onClick={() => openFolderById(f.id, true)}
                        className="group p-4 rounded-lg bg-[#14161A] border border-[#242830] hover:border-[#F2B705] text-left transition-colors flex items-start gap-3 cursor-pointer disabled:opacity-50"
                      >
                        <FolderOpen className="w-4 h-4 text-[#F2B705] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[#F4F4F6] truncate group-hover:text-[#F2B705] transition-colors">
                            {f.name}
                          </div>
                          <div className="text-[11px] text-[#7C8494] mt-1 font-mono tabular-nums">
                            {f.shared ? 'Được chia sẻ · ' : ''}
                            {f.modifiedTime
                              ? new Date(f.modifiedTime).toLocaleDateString('vi-VN')
                              : '—'}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : (
          /* ===================== ACTIVE WORKSPACE VIEW ===================== */
          <div className="flex flex-col gap-5 animate-fp-fade">
            {/* Folder header + summary metrics */}
            <div className="flex flex-col gap-4 border-b border-[#1E2127] pb-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={handleCloseActiveFolder}
                    className="p-2 rounded-md bg-[#14161A] border border-[#262930] text-[#9CA3AF] hover:text-[#F4F4F6] hover:border-[#3A3F4B] cursor-pointer shrink-0"
                    title="Chọn thư mục khác"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <h1 className="font-display text-xl md:text-2xl font-bold tracking-tight text-[#F4F4F6] truncate">
                      {activeFolder.name}
                    </h1>
                    <div className="text-xs text-[#8E95A2] font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                      <span>{activeFolder.source === 'local' ? 'Máy tính' : 'Google Drive'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{stats.total.toLocaleString('vi-VN')} ảnh</span>
                      {hashedCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{groups.length} nhóm trùng</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#34D399]">{stats.keep} giữ</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#F2B705]">{stats.duplicate} trùng</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#FB7185]">{stats.blurry} mờ</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Streamlined Toolbar */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {undoStack.length > 0 && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      title="Hoàn tác thao tác gần nhất (Ctrl+Z)"
                      className="h-9 px-3 rounded-md text-xs font-medium bg-[#151820] border border-[#2B303D] text-[#D4D7DE] hover:border-[#F2B705] hover:text-[#F4F4F6] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Hoàn tác
                    </button>
                  )}

                  {sortedAndFilteredGroups.length > 0 && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleStartGroupTriage}
                      title="Duyệt liên tục từng nhóm trùng trong chế độ so sánh lớn"
                      className="h-9 px-3 rounded-md text-xs font-medium bg-[#151820] border border-[#2B303D] text-[#E5E7EB] hover:border-[#F2B705] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-45 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 text-[#F2B705]" />
                      Soi từng nhóm
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSmartToolsOpen((v) => !v)}
                    aria-expanded={smartToolsOpen}
                    className={`h-9 px-3 rounded-md text-xs font-medium border inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                      smartToolsOpen
                        ? 'bg-[#F2B705]/15 border-[#F2B705]/60 text-[#F2B705]'
                        : 'bg-[#151820] border-[#2B303D] text-[#D4D7DE] hover:border-[#4B5563]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Công cụ
                  </button>

                  <button
                    type="button"
                    onClick={cycleGridDensity}
                    title={`Đổi kích thước lưới ảnh (hiện tại: ${
                      gridDensity === 'compact'
                        ? 'Gọn'
                        : gridDensity === 'large'
                          ? 'Lớn'
                          : 'Vừa'
                    })`}
                    className="h-9 px-2.5 rounded-md text-xs font-medium bg-[#151820] border border-[#2B303D] text-[#A1A7B3] hover:text-[#F4F4F6] hover:border-[#4B5563] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {gridDensity === 'compact'
                        ? 'Gọn'
                        : gridDensity === 'large'
                          ? 'Lớn'
                          : 'Vừa'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShortcutsOpen(true)}
                    title="Xem bảng phím tắt (?)"
                    aria-label="Xem bảng phím tắt"
                    className="h-9 w-9 rounded-md bg-[#151820] border border-[#2B303D] text-[#A1A7B3] hover:text-[#F4F4F6] hover:border-[#4B5563] inline-flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Keyboard className="w-4 h-4" />
                  </button>

                  {hashedCount < stats.total ? (
                    <button
                      type="button"
                      disabled={isBusy || photos.length === 0}
                      onClick={handleRunLocalScan}
                      className="h-9 px-4 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      {scanProgress.phase === 'hashing' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Zap className="w-4 h-4" />
                      )}
                      {hashedCount > 0
                        ? `Quét tiếp (${(stats.total - hashedCount).toLocaleString('vi-VN')})`
                        : 'Lọc ảnh OK nhất'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={(selectedIds.size === 0 && stats.keep === 0) || isBusy}
                        onClick={() => setDownloadMode('selected')}
                        className="h-9 px-3.5 rounded-md text-xs font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Tải ảnh OK ({(selectedIds.size > 0 ? selectedIds.size : stats.keep).toLocaleString('vi-VN')})
                      </button>

                      {activeFolder.source === 'local' ? (
                        <button
                          type="button"
                          disabled={(selectedIds.size === 0 && stats.keep === 0) || isBusy}
                          onClick={handleCopyLocalToFolder}
                          className="h-9 px-3.5 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          Chép ra thư mục mới
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            stats.keep + stats.duplicate + stats.blurry + stats.labeledCount === 0 ||
                            isBusy
                          }
                          onClick={() => setOrganizeOpen(true)}
                          className="h-9 px-3.5 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          Lưu thư mục Drive
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Mobile tabs */}
              <div className="flex md:hidden items-center gap-1 p-1 bg-[#14161A] rounded-lg overflow-x-auto">
                {(
                  [
                    ['groups', `Nhóm (${groups.length})`],
                    ['all', `Tất cả (${stats.total})`],
                    ['keep', `Giữ (${stats.keep})`],
                    ['flagged', `Trùng/Mờ (${stats.duplicate + stats.blurry})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      tab === key ? 'bg-[#222630] text-[#F2B705]' : 'text-[#9CA3AF]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Active progress bar */}
              {isBusy && (
                <div className="rounded-lg bg-[#14171D] border border-[#2C313C] px-4 py-3 flex flex-col gap-2 animate-fp-fade">
                  <div className="flex items-center justify-between text-xs gap-4">
                    <span className="text-[#F4F4F6] flex items-center gap-2 min-w-0">
                      <Loader2 className="w-3.5 h-3.5 text-[#F2B705] animate-spin shrink-0" />
                      <span className="truncate">{scanProgress.label}</span>
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      {scanProgress.total > 0 && (
                        <span className="font-mono tabular-nums text-[#F2B705]">
                          {Math.min(100, Math.round((scanProgress.current / scanProgress.total) * 100))}%
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          abortRef.current = true;
                        }}
                        className="text-[#A1A7B3] hover:text-[#FEF08A] font-medium cursor-pointer transition-colors"
                      >
                        Tạm dừng
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#222630] overflow-hidden">
                    <div
                      className="h-full bg-[#F2B705] transition-all duration-300 fp-progress-bar rounded-full"
                      style={{
                        width: `${
                          scanProgress.total > 0
                            ? Math.max(4, Math.min(100, Math.round((scanProgress.current / scanProgress.total) * 100)))
                            : 25
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Notice banner */}
              {notice && (
                <div
                  className={`rounded-lg px-4 py-3 border text-xs flex flex-wrap items-center justify-between gap-3 animate-fp-fade ${
                    notice.type === 'success'
                      ? 'bg-[#0F211B] border-[#1E4B3B] text-[#A7F3D0]'
                      : notice.type === 'error'
                        ? 'bg-[#261416] border-[#5B262A] text-[#FECACA]'
                        : 'bg-[#161920] border-[#2C313C] text-[#D4D7DE]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {notice.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                    <span>{notice.text}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {notice.showUndo && undoStack.length > 0 && (
                      <button
                        type="button"
                        onClick={handleUndo}
                        className="h-7 px-2.5 rounded bg-[#1E232E] hover:bg-[#2A303E] border border-[#363E4F] text-[#F4F4F6] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Undo2 className="w-3 h-3" />
                        Hoàn tác
                      </button>
                    )}
                    {notice.showQuickActions && stats.keep > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDownloadMode('selected')}
                          className="h-7 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          Tải {stats.keep.toLocaleString('vi-VN')} ảnh OK (ZIP)
                        </button>
                        {activeFolder.source === 'local' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleCopyLocalToFolder}
                            className="h-7 px-3 rounded bg-[#F2B705] hover:bg-[#F5C736] text-[#0C0D10] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <FolderPlus className="w-3 h-3" />
                            Chép ra thư mục mới
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setOrganizeOpen(true)}
                            className="h-7 px-3 rounded bg-[#F2B705] hover:bg-[#F5C736] text-[#0C0D10] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <FolderPlus className="w-3 h-3" />
                            Lưu thư mục Drive
                          </button>
                        )}
                      </>
                    )}
                    {notice.linkUrl && (
                      <a
                        href={notice.linkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline font-medium text-[#F4F4F6]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {notice.linkLabel || 'Mở trên Drive'}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotice(null)}
                      aria-label="Đóng thông báo"
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Search, Filter & Sort bar (visible in BOTH Groups and Grid views!) */}
            {photos.length > 0 && (
              <div className="rounded-lg bg-[#111318] border border-[#222630] p-3 flex flex-col gap-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[220px] max-w-sm">
                    <Search className="w-3.5 h-3.5 text-[#7C8494] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm tên ảnh, ảnh trùng, nhãn thư mục, thẻ..."
                      className="w-full h-8 pl-8 pr-3 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F2B705]"
                    />
                  </div>

                  {tab === 'groups' ? (
                    <>
                      <select
                        value={groupSort}
                        onChange={(e) => setGroupSort(e.target.value as typeof groupSort)}
                        aria-label="Sắp xếp nhóm trùng"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="time-asc">Sắp xếp: Thời gian cũ → mới</option>
                        <option value="time-desc">Sắp xếp: Thời gian mới → cũ</option>
                        <option value="size-desc">Sắp xếp: Nhiều ảnh trùng nhất</option>
                        <option value="sim-desc">Sắp xếp: Giống nhau nhất (%)</option>
                      </select>

                      <select
                        value={groupFilter}
                        onChange={(e) => setGroupFilter(e.target.value as typeof groupFilter)}
                        aria-label="Lọc nhóm trùng"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="all">Lọc nhóm: Tất cả</option>
                        <option value="unreviewed">Có ảnh chưa duyệt</option>
                        <option value="has-keep">Đã có ảnh giữ lại</option>
                        <option value="min3">Từ 3 ảnh trở lên</option>
                        <option value="high-sim">Độ giống ≥ 85%</option>
                      </select>
                    </>
                  ) : (
                    <>
                      <select
                        value={photoSort}
                        onChange={(e) => setPhotoSort(e.target.value as typeof photoSort)}
                        aria-label="Sắp xếp ảnh"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="time-asc">Sắp xếp: Chụp cũ → mới</option>
                        <option value="time-desc">Sắp xếp: Chụp mới → cũ</option>
                        <option value="sharp-desc">Nét nhất trước</option>
                        <option value="sharp-asc">Mờ nhất trước</option>
                        <option value="sim-desc">Độ trùng cao nhất (%)</option>
                        <option value="size-desc">Dung lượng lớn nhất</option>
                        <option value="name-asc">Tên file (A → Z)</option>
                      </select>

                      <select
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                        aria-label="Lọc trạng thái"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="all">Trạng thái: Tất cả</option>
                        <option value="keep">Giữ lại</option>
                        <option value="duplicate">Trùng lặp</option>
                        <option value="blurry">Mờ / Rung</option>
                        <option value="unreviewed">Chưa duyệt</option>
                      </select>

                      <select
                        value={filterQuality}
                        onChange={(e) => setFilterQuality(e.target.value as typeof filterQuality)}
                        aria-label="Lọc chất lượng"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="all">Độ nét / Sáng: Tất cả</option>
                        <option value="sharp">Rất nét (≥ 7/10)</option>
                        <option value="blurry">Mờ / Rung (&lt; 4/10)</option>
                        <option value="Đủ sáng">Đủ sáng</option>
                        <option value="Thiếu sáng">Thiếu sáng</option>
                        <option value="Cháy sáng">Cháy sáng</option>
                      </select>

                      <select
                        value={filterOrientation}
                        onChange={(e) =>
                          setFilterOrientation(e.target.value as typeof filterOrientation)
                        }
                        aria-label="Lọc khung hình"
                        className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#D4D7DE] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                      >
                        <option value="all">Khung hình: Tất cả</option>
                        <option value="Ảnh ngang">Ảnh ngang</option>
                        <option value="Ảnh dọc">Ảnh dọc</option>
                      </select>
                    </>
                  )}

                  {customLabelSummaries.length > 0 && (
                    <select
                      value={filterLabel}
                      onChange={(e) => setFilterLabel(e.target.value)}
                      aria-label="Lọc theo nhãn thư mục"
                      className="h-8 px-2.5 rounded-md bg-[#171A20] border border-[#2A2F3A] text-xs text-[#93C5FD] focus:outline-none focus:border-[#F2B705] cursor-pointer"
                    >
                      <option value="all">Nhãn: Tất cả</option>
                      {customLabelSummaries.map((lb) => (
                        <option key={lb.label} value={lb.label}>
                          {lb.label} ({lb.count})
                        </option>
                      ))}
                    </select>
                  )}

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="h-8 px-2.5 rounded-md text-xs text-[#FCA5A5] hover:bg-[#2A1A1D] cursor-pointer whitespace-nowrap"
                    >
                      Xoá lọc
                    </button>
                  )}

                  <span className="ml-auto text-xs text-[#8E95A2] font-mono tabular-nums whitespace-nowrap">
                    {tab === 'groups'
                      ? `${visibleGroups.length}/${sortedAndFilteredGroups.length} nhóm`
                      : `${visibleGridPhotos.length.toLocaleString('vi-VN')}/${filteredPhotos.length.toLocaleString('vi-VN')} ảnh`}
                  </span>
                </div>

                {allTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedTag(null)}
                      className={`px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer ${
                        selectedTag === null
                          ? 'bg-[#F2B705] text-[#0C0D10] font-semibold'
                          : 'bg-[#171A20] text-[#9CA3AF] hover:text-[#F4F4F6]'
                      }`}
                    >
                      Tất cả thẻ
                    </button>
                    {allTags.map(([tagName, count]) => (
                      <button
                        key={tagName}
                        type="button"
                        onClick={() => setSelectedTag(selectedTag === tagName ? null : tagName)}
                        className={`px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer ${
                          selectedTag === tagName
                            ? 'bg-[#F2B705] text-[#0C0D10] font-semibold'
                            : 'bg-[#171A20] text-[#A1A7B3] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {tagName}{' '}
                        <span className="font-mono tabular-nums opacity-70">{count}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7C8494]">
                  <span>
                    Giữ <kbd className="font-mono text-[#A1A7B3]">Shift</kbd> + nhấp ô vuông để chọn nhanh cả dải · Nhấn{' '}
                    <button
                      type="button"
                      onClick={() => setShortcutsOpen(true)}
                      className="font-mono text-[#D4D7DE] hover:text-[#F2B705] underline cursor-pointer"
                    >
                      ?
                    </button>{' '}
                    xem phím tắt
                  </span>
                  {navigablePhotoIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleSelectAllVisible}
                      className="text-[#93C5FD] hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      Chọn tất cả đang hiển thị ({navigablePhotoIds.length.toLocaleString('vi-VN')})
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Collapsible Smart Tools Panel */}
            {photos.length > 0 && (
              <SmartToolsPanel
                open={smartToolsOpen}
                hasFeatures={hasFeatures}
                isBusy={isBusy}
                sensitivity={sensitivity}
                burstWindowSec={burstWindowSec}
                dimFlagged={dimFlagged}
                unverifiedGroupsCount={unverifiedGroups.length}
                untaggedKeepCount={untaggedKeepPhotos.length}
                totalPhotos={photos.length}
                onChangeSensitivity={handleChangeSensitivity}
                onToggleDimFlagged={() => setDimFlagged((v) => !v)}
                onAutoSessionLabels={handleAutoSessionLabels}
                onAutoPickAllGroups={handleAutoPickAllGroups}
                onVerifyRemainingGroups={() => void handleAiVerifyGroups(unverifiedGroups)}
                onAiTagKeptPhotos={() => void handleRunAiTagging(untaggedKeepPhotos)}
                onExportCsv={handleExportCsv}
              />
            )}

            {/* Empty folder state */}
            {photos.length === 0 ? (
              <div className="rounded-xl border border-[#22252C] bg-[#121418] p-12 text-center flex flex-col items-center gap-3">
                <FolderOpen className="w-8 h-8 text-[#6B7280]" />
                <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                  Thư mục này chưa có ảnh nào
                </h2>
                <p className="text-sm text-[#8E95A2] max-w-md">
                  Thử bật tuỳ chọn quét thư mục con hoặc mở một đường link Google Drive khác.
                </p>
              </div>
            ) : tab === 'groups' ? (
              /* ===================== GROUPS VIEW (PAGINATED) ===================== */
              <div className="flex flex-col gap-10">
                {groups.length === 0 && (
                  <div className="rounded-xl border border-[#22252C] bg-[#121418] p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                        {hasFeatures
                          ? 'Không có ảnh nào bị chụp trùng liên tiếp'
                          : `Sẵn sàng lọc ${stats.total.toLocaleString('vi-VN')} ảnh`}
                      </h2>
                      <p className="text-sm text-[#949BAA]">
                        {hasFeatures
                          ? 'Tất cả ảnh đều khác góc chụp. Bạn có thể xem trước ở tab Giữ lại rồi tải về hoặc lưu ra thư mục mới.'
                          : 'Nhấn nút "Lọc ảnh OK nhất" để tự gom nhóm trùng, chấm độ nét & ánh sáng và giữ lại 1 tấm đẹp nhất mỗi nhóm.'}
                      </p>
                    </div>
                    {!hasFeatures && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleRunLocalScan}
                        className="h-10 px-5 rounded-md bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer"
                      >
                        <Zap className="w-4 h-4" />
                        Lọc ảnh OK nhất
                      </button>
                    )}
                  </div>
                )}

                {visibleGroups.map((group) => {
                  const rawPhotos = group.photoIds
                    .map((id) => photoById.get(id))
                    .filter((p): p is DrivePhoto => Boolean(p));
                  const bestPhoto =
                    (group.anchorPhotoId ? photoById.get(group.anchorPhotoId) : undefined) ||
                    pickBestPhotoInGroup(rawPhotos);

                  // Sort photos inside each group: #1 anchor/best FIRST, then highest similarity % descending
                  const groupPhotos = [...rawPhotos].sort((a, b) => {
                    if (bestPhoto && a.id === bestPhoto.id) return -1;
                    if (bestPhoto && b.id === bestPhoto.id) return 1;
                    const simDiff = (b.similarityToBest ?? 0) - (a.similarityToBest ?? 0);
                    if (simDiff !== 0) return simDiff;
                    return (a.captureMs || 0) - (b.captureMs || 0);
                  });

                  return (
                    <section
                      key={group.id}
                      className="flex flex-col gap-4 border-b border-[#1A1D24] pb-8"
                    >
                      <div className="flex flex-wrap items-end justify-between gap-4">
                        <div className="flex flex-col gap-1">
                          <h2 className="font-display text-lg font-semibold text-[#F4F4F6]">
                            {group.title}
                          </h2>
                          <p className="text-xs text-[#8E95A2] font-mono tabular-nums flex flex-wrap items-center gap-x-2">
                            <span>{groupPhotos.length} ảnh</span>
                            {group.avgSimilarity && (
                              <span className="text-[#F2B705]">
                                · Giống TB {group.avgSimilarity}%
                                {group.maxSimilarity && group.maxSimilarity > group.avgSimilarity
                                  ? ` (cao nhất ${group.maxSimilarity}%)`
                                  : ''}
                              </span>
                            )}
                            {bestPhoto && (
                              <span className="text-[#34D399]">
                                · Ảnh chuẩn: {bestPhoto.name}
                              </span>
                            )}
                            <span>{group.source === 'ai' ? '· Đã đối chiếu AI' : '· Khớp 3 yếu tố'}</span>
                          </p>
                          {(group.subject || group.setting || group.content) && (
                            <p className="text-[11px] text-[#7C8494] flex flex-wrap items-center gap-x-2">
                              {group.subject && <span>Chủ thể: {group.subject}</span>}
                              {group.setting && <span>· Bối cảnh: {group.setting}</span>}
                              {group.content && <span>· Nội dung: {group.content}</span>}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {group.source !== 'ai' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAiVerifyGroups([group])}
                              className="h-8 px-2.5 rounded text-xs font-medium bg-[#171A20] border border-[#262930] text-[#FDE68A] hover:border-[#F2B705] disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                              title="Dùng Gemini AI kiểm tra lại chủ thể, bối cảnh & độ nét nhóm này"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-[#F2B705]" />
                              AI đối chiếu
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleKeepAllInGroup(group.id)}
                            className="h-8 px-2.5 rounded text-xs font-medium bg-[#171A20] border border-[#262930] text-[#9CA3AF] hover:text-[#F4F4F6] hover:border-[#4B5563] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                            title="Gỡ gom trùng và giữ toàn bộ ảnh trong nhóm này"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Giữ cả nhóm
                          </button>
                          <button
                            type="button"
                            onClick={() => openGroupInCompare(group)}
                            className="h-8 px-3 rounded text-xs font-medium bg-[#171A20] border border-[#262930] text-[#D4D7DE] hover:border-[#F2B705] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <Columns2 className="w-3.5 h-3.5" />
                            So sánh cạnh nhau
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApplyGroupSuggestion(group)}
                            className="h-8 px-3 rounded text-xs font-medium bg-[#10B981]/15 text-[#34D399] hover:bg-[#10B981]/25 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Chốt ảnh OK nhất
                          </button>
                        </div>
                      </div>

                      <div className={`grid ${gridColsClass}`}>
                        {groupPhotos.map((p) => {
                          const maxGroupBytes = Math.max(...groupPhotos.map((gp) => gp.size || 0));
                          return (
                            <PhotoCard
                              key={p.id}
                              photo={p}
                              token={token}
                              maxGroupBytes={maxGroupBytes}
                              selected={selectedIds.has(p.id)}
                              onToggleSelect={handleToggleSelect}
                              isBestSuggestion={
                                p.id === bestPhoto?.id && bestPhoto?.sharpnessScore !== undefined
                              }
                              onMark={handleMark}
                              onKeepOnlyInGroup={(pid) => handleKeepOnlyInGroup(group.id, pid)}
                              onCompareWithAnchor={(pid, anchorId) =>
                                setCompareState({
                                  photoId: pid,
                                  referenceId: anchorId,
                                  scopeIds: groupPhotos.map((gp) => gp.id),
                                  groupId: group.id,
                                })
                              }
                              onOpenCompare={(pid) =>
                                setCompareState({
                                  photoId: pid,
                                  referenceId: bestPhoto?.id || null,
                                  scopeIds: groupPhotos.map((gp) => gp.id),
                                  groupId: group.id,
                                })
                              }
                              focused={focusedPhotoId === p.id}
                              compact={gridDensity === 'compact'}
                              dimFlagged={dimFlagged}
                            />
                          );
                        })}
                      </div>
                    </section>
                  );
                })}

                {groups.length > 0 && sortedAndFilteredGroups.length === 0 && (
                  <div className="rounded-xl border border-[#22252C] bg-[#121418] p-10 text-center text-sm text-[#8E95A2]">
                    Không có nhóm trùng nào khớp bộ lọc hiện tại.{' '}
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="text-[#F2B705] underline cursor-pointer ml-1"
                    >
                      Xoá bộ lọc
                    </button>
                  </div>
                )}

                {sortedAndFilteredGroups.length > visibleGroupsCount && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => setVisibleGroupsCount((c) => c + GROUPS_PAGE_SIZE)}
                      className="h-10 px-6 rounded-md bg-[#161920] border border-[#2C313C] hover:border-[#F2B705] text-xs font-medium text-[#F4F4F6] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ChevronDown className="w-4 h-4" />
                      Xem thêm nhóm ({sortedAndFilteredGroups.length - visibleGroupsCount} nhóm còn lại)
                    </button>
                  </div>
                )}

                {/* Standalone / ungrouped photos (paginated) */}
                {ungroupedPhotos.length > 0 && (
                  <section className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
                          {groups.length > 0 ? 'Ảnh đơn lẻ khác' : 'Danh sách ảnh trong thư mục'}
                        </h2>
                        <p className="text-xs text-[#8E95A2] font-mono tabular-nums mt-0.5">
                          Hiển thị {visibleStandalone.length.toLocaleString('vi-VN')} /{' '}
                          {ungroupedPhotos.length.toLocaleString('vi-VN')} ảnh
                        </p>
                      </div>
                    </div>

                    <div className={`grid ${gridColsClass}`}>
                      {visibleStandalone.map((p) => (
                        <PhotoCard
                          key={p.id}
                          photo={p}
                          token={token}
                          selected={selectedIds.has(p.id)}
                          onToggleSelect={handleToggleSelect}
                          onMark={handleMark}
                          onOpenCompare={(pid) => {
                            setFocusedPhotoId(pid);
                            setCompareState({
                              photoId: pid,
                              referenceId: null,
                              scopeIds: ungroupedPhotos.slice(0, 500).map((up) => up.id),
                            });
                          }}
                          focused={focusedPhotoId === p.id}
                          compact={gridDensity === 'compact'}
                          dimFlagged={dimFlagged}
                        />
                      ))}
                    </div>

                    {ungroupedPhotos.length > visibleStandaloneCount && (
                      <div className="flex justify-center pt-2">
                        <button
                          type="button"
                          onClick={() => setVisibleStandaloneCount((c) => c + PHOTOS_PAGE_SIZE)}
                          className="h-10 px-6 rounded-md bg-[#161920] border border-[#2C313C] hover:border-[#F2B705] text-xs font-medium text-[#F4F4F6] inline-flex items-center gap-2 cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                          Xem thêm ảnh (
                          {(ungroupedPhotos.length - visibleStandaloneCount).toLocaleString(
                            'vi-VN'
                          )}{' '}
                          còn lại)
                        </button>
                      </div>
                    )}
                  </section>
                )}
              </div>
            ) : (
              /* ===================== FILTERED GRID VIEW (PAGINATED) ===================== */
              <>
                {filteredPhotos.length === 0 ? (
                  <div className="rounded-xl border border-[#22252C] bg-[#121418] p-10 text-center text-sm text-[#8E95A2]">
                    Không có ảnh nào khớp bộ lọc hiện tại.
                  </div>
                ) : (
                  <div className="flex flex-col gap-6">
                    <div className={`grid ${gridColsClass}`}>
                      {visibleGridPhotos.map((p) => (
                        <PhotoCard
                          key={p.id}
                          photo={p}
                          token={token}
                          selected={selectedIds.has(p.id)}
                          onToggleSelect={handleToggleSelect}
                          onMark={handleMark}
                          onCompareWithAnchor={(pid, anchorId) => {
                            setFocusedPhotoId(pid);
                            setCompareState({
                              photoId: pid,
                              referenceId: anchorId,
                              scopeIds: p.groupId
                                ? groups.find((g) => g.id === p.groupId)?.photoIds || [anchorId, pid]
                                : [anchorId, pid],
                              groupId: p.groupId,
                            });
                          }}
                          onOpenCompare={(pid) => {
                            setFocusedPhotoId(pid);
                            setCompareState({
                              photoId: pid,
                              referenceId: p.duplicateOfId || null,
                              scopeIds: filteredPhotos.slice(0, 500).map((fp) => fp.id),
                              groupId: p.groupId,
                            });
                          }}
                          focused={focusedPhotoId === p.id}
                          compact={gridDensity === 'compact'}
                          dimFlagged={dimFlagged}
                        />
                      ))}
                    </div>

                    {filteredPhotos.length > visibleGridCount && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => setVisibleGridCount((c) => c + PHOTOS_PAGE_SIZE)}
                          className="h-10 px-6 rounded-md bg-[#161920] border border-[#2C313C] hover:border-[#F2B705] text-xs font-medium text-[#F4F4F6] inline-flex items-center gap-2 cursor-pointer"
                        >
                          <ChevronDown className="w-4 h-4" />
                          Xem thêm ảnh (
                          {(filteredPhotos.length - visibleGridCount).toLocaleString('vi-VN')} còn
                          lại)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* In-place re-auth modal to protect 2,000-photo scanning sessions */}
      {reauthNeeded && (
        <div
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-[#16181D] border border-[#2C313C] p-6 flex flex-col gap-4">
            <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
              Cần gia hạn phiên Google Drive
            </h2>
            <p className="text-sm text-[#A1A7B3] leading-relaxed">
              {reauthNeeded} Kết quả quét và đánh dấu của bạn vẫn được giữ nguyên trong trang này —
              chỉ cần đăng nhập lại để tiếp tục.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2 rounded-md text-xs font-medium text-[#A1A7B3] hover:text-[#F4F4F6] cursor-pointer"
              >
                Thoát
              </button>
              <button
                type="button"
                disabled={isReauthing}
                onClick={handleInPlaceReauth}
                className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {isReauthing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Gia hạn đăng nhập
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Bulk Selection Bar */}
      {activeFolder && (
        <FloatingSelectionBar
          selectedCount={selectedIds.size}
          visibleCount={navigablePhotoIds.length}
          existingLabels={customLabelSummaries.map((lb) => lb.label)}
          labelDraft={labelDraft}
          isBusy={isBusy}
          onChangeLabelDraft={setLabelDraft}
          onAssignLabel={handleAssignLabelToSelected}
          onMarkSelected={handleMarkSelected}
          onSelectAllVisible={handleSelectAllVisible}
          onClearSelection={handleClearSelection}
          onDownloadSelected={() => setDownloadMode('selected')}
          onAiTagSelected={() =>
            void handleRunAiTagging(photos.filter((p) => selectedIds.has(p.id)))
          }
        />
      )}

      {/* Modals */}
      {compareState && (
        <CompareModal
          photos={compareState.scopeIds
            .map((id) => photoById.get(id))
            .filter((p): p is DrivePhoto => Boolean(p))}
          activeId={compareState.photoId}
          referenceId={compareState.referenceId}
          token={token}
          autoAdvance={autoAdvance}
          onToggleAutoAdvance={() => setAutoAdvance((v) => !v)}
          groupInfo={activeCompareGroupInfo}
          onPrevGroup={activeCompareGroupIdx > 0 ? handleComparePrevGroup : undefined}
          onNextGroup={
            activeCompareGroupIdx >= 0 && activeCompareGroupIdx < sortedAndFilteredGroups.length - 1
              ? handleCompareNextGroup
              : undefined
          }
          onKeepAllInGroup={compareState.groupId ? handleCompareKeepAllInGroup : undefined}
          onClose={() => setCompareState(null)}
          onSelectPhoto={(id) => setCompareState((prev) => (prev ? { ...prev, photoId: id } : null))}
          onMark={handleMark}
          onKeepOnlyInGroup={
            compareState.groupId
              ? (pid) => handleKeepOnlyInGroup(compareState.groupId!, pid)
              : undefined
          }
          onUpdateTags={handleUpdateTags}
        />
      )}

      {activeFolder && organizeOpen && (
        <OrganizeModal
          open={organizeOpen}
          folder={activeFolder}
          customLabels={customLabelSummaries}
          keepCount={stats.keep}
          duplicateCount={stats.duplicate}
          blurryCount={stats.blurry}
          onClose={() => setOrganizeOpen(false)}
          onSubmit={handleOrganizeSubmit}
        />
      )}

      {activeFolder && downloadMode && (
        <DownloadModal
          open={Boolean(downloadMode)}
          title={
            downloadMode === 'selected'
              ? 'Tải các ảnh OK đã chọn về máy'
              : 'Tải toàn bộ ảnh về máy'
          }
          defaultFolderName={`${activeFolder.name}_FramePick`}
          isLocal={activeFolder.source === 'local'}
          count={
            downloadMode === 'selected'
              ? selectedIds.size > 0
                ? selectedIds.size
                : stats.keep
              : photos.length
          }
          estimatedOriginalMb={
            (downloadMode === 'selected'
              ? selectedIds.size > 0
                ? photos.filter((p) => selectedIds.has(p.id))
                : photos.filter((p) => p.mark === 'keep')
              : photos
            ).reduce((sum, p) => sum + p.size / (1024 * 1024), 0)
          }
          onClose={() => setDownloadMode(null)}
          onConfirm={handleDownloadConfirm}
        />
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ConfirmDialog config={confirmConfig} onCancel={() => setConfirmConfig(null)} />
    </div>
  );
}
