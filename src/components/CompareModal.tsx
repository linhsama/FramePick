import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
  AlertTriangle,
  Columns2,
  ExternalLink,
  Plus,
  Loader2,
  ZoomIn,
  ZoomOut,
  Layers,
  SkipForward,
  CheckCheck,
  RotateCcw,
} from 'lucide-react';
import { DrivePhoto, MarkStatus } from '../types';
import { formatFileSize } from '../lib/drive';
import { getThumbnailSrc, verifyLocalPatchMatch } from '../lib/similarity';

type CompareViewMode = 'single' | 'split' | 'blink';

interface CompareModalProps {
  photos: DrivePhoto[];
  activeId: string | null;
  referenceId?: string | null;
  token: string | null;
  autoAdvance: boolean;
  onToggleAutoAdvance: () => void;
  groupInfo?: {
    title: string;
    index: number;
    total: number;
  } | null;
  onPrevGroup?: () => void;
  onNextGroup?: () => void;
  onKeepAllInGroup?: () => void;
  onClose: () => void;
  onSelectPhoto: (id: string) => void;
  onMark: (id: string, mark: MarkStatus) => void;
  onKeepOnlyInGroup?: (id: string) => void;
  onUpdateTags: (id: string, tags: string[]) => void;
}

function getHighResSrc(photo: DrivePhoto, token: string | null): string | null {
  if (photo.localPreviewUrl) {
    return photo.localPreviewUrl;
  }
  if (photo.thumbnailLink) {
    return photo.thumbnailLink.replace(/=s\d+(-[a-zA-Z0-9]+)?$/, '=s1400');
  }
  return getThumbnailSrc(photo, token);
}

export function CompareModal({
  photos,
  activeId,
  referenceId,
  token,
  autoAdvance,
  onToggleAutoAdvance,
  groupInfo,
  onPrevGroup,
  onNextGroup,
  onKeepAllInGroup,
  onClose,
  onSelectPhoto,
  onMark,
  onKeepOnlyInGroup,
  onUpdateTags,
}: CompareModalProps) {
  const activeIndex = photos.findIndex((p) => p.id === activeId);
  const activePhoto = activeIndex >= 0 ? photos[activeIndex] : null;
  const referencePhoto =
    referenceId && referenceId !== activeId
      ? photos.find((p) => p.id === referenceId) || null
      : null;

  const [viewMode, setViewMode] = useState<CompareViewMode>(referencePhoto ? 'split' : 'single');
  const [blinkShowingRef, setBlinkShowingRef] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<1 | 2 | 3>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [newTag, setNewTag] = useState('');
  const [activeImgLoading, setActiveImgLoading] = useState(true);
  const [refImgLoading, setRefImgLoading] = useState(true);

  useEffect(() => {
    setViewMode((prev) => {
      if (!referencePhoto) return 'single';
      return prev === 'single' ? 'split' : prev;
    });
    setBlinkShowingRef(false);
    setActiveImgLoading(true);
    setRefImgLoading(true);
  }, [referencePhoto?.id, activeId]);

  // Reset pan when returning to 1x zoom
  useEffect(() => {
    if (zoomLevel === 1) setPan({ x: 0, y: 0 });
  }, [zoomLevel]);

  const advanceIfEnabled = useCallback(() => {
    if (!autoAdvance) return;
    if (activeIndex >= 0 && activeIndex < photos.length - 1) {
      onSelectPhoto(photos[activeIndex + 1].id);
    } else if (onNextGroup) {
      onNextGroup();
    }
  }, [autoAdvance, activeIndex, photos, onSelectPhoto, onNextGroup]);

  const handleMarkWithAdvance = useCallback(
    (mark: MarkStatus) => {
      if (!activePhoto) return;
      const nextMark = activePhoto.mark === mark ? 'unreviewed' : mark;
      onMark(activePhoto.id, nextMark);
      if (nextMark !== 'unreviewed') {
        advanceIfEnabled();
      }
    },
    [activePhoto, onMark, advanceIfEnabled]
  );

  const handleKeepOnlyWithAdvance = useCallback(() => {
    if (!activePhoto || !onKeepOnlyInGroup) return;
    onKeepOnlyInGroup(activePhoto.id);
    if (autoAdvance && onNextGroup) {
      onNextGroup();
    }
  }, [activePhoto, onKeepOnlyInGroup, autoAdvance, onNextGroup]);

  const handleKeepAllWithAdvance = useCallback(() => {
    if (!onKeepAllInGroup) return;
    onKeepAllInGroup();
    if (autoAdvance && onNextGroup) {
      onNextGroup();
    }
  }, [onKeepAllInGroup, autoAdvance, onNextGroup]);

  const cycleZoom = useCallback(() => {
    setZoomLevel((z) => (z === 1 ? 2 : z === 2 ? 3 : 1));
  }, []);

  useEffect(() => {
    if (!activePhoto) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && activeIndex < photos.length - 1) {
        e.preventDefault();
        onSelectPhoto(photos[activeIndex + 1].id);
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        e.preventDefault();
        onSelectPhoto(photos[activeIndex - 1].id);
      } else if (e.key === ' ' && referencePhoto) {
        e.preventDefault();
        setViewMode('blink');
        setBlinkShowingRef(true);
      } else if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        cycleZoom();
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handleMarkWithAdvance('keep');
      } else if (e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleMarkWithAdvance('duplicate');
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleMarkWithAdvance('blurry');
      } else if (e.key.toLowerCase() === 'g' && onKeepOnlyInGroup && photos.length > 1) {
        e.preventDefault();
        handleKeepOnlyWithAdvance();
      } else if (e.key.toLowerCase() === 'a' && onKeepAllInGroup) {
        e.preventDefault();
        handleKeepAllWithAdvance();
      } else if (e.key.toLowerCase() === 'n' && onNextGroup) {
        e.preventDefault();
        onNextGroup();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        setBlinkShowingRef(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    activePhoto,
    activeIndex,
    photos,
    referencePhoto,
    onClose,
    onSelectPhoto,
    onKeepOnlyInGroup,
    onKeepAllInGroup,
    onNextGroup,
    cycleZoom,
    handleMarkWithAdvance,
    handleKeepOnlyWithAdvance,
    handleKeepAllWithAdvance,
  ]);

  // Filmstrip window around activeIndex (up to 25 thumbs for snappy rendering)
  const filmstripPhotos = useMemo(() => {
    if (photos.length <= 25) return photos;
    const half = 12;
    const start = Math.max(0, Math.min(photos.length - 25, activeIndex - half));
    return photos.slice(start, start + 25);
  }, [photos, activeIndex]);

  if (!activePhoto) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoomLevel === 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, ox: pan.x, oy: pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({ x: panStartRef.current.ox + dx, y: panStartRef.current.oy + dy });
  };

  const handlePointerUp = () => {
    setIsPanning(false);
    panStartRef.current = null;
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTag.trim().replace(/^#+/, '');
    if (!cleaned) return;
    if (!activePhoto.tags.includes(cleaned)) {
      onUpdateTags(activePhoto.id, [...activePhoto.tags, cleaned]);
    }
    setNewTag('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    onUpdateTags(
      activePhoto.id,
      activePhoto.tags.filter((t) => t !== tagToRemove)
    );
  };

  const imgTransformStyle =
    zoomLevel > 1
      ? {
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomLevel})`,
          transition: isPanning ? 'none' : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
        }
      : undefined;

  const effectiveViewMode: CompareViewMode = referencePhoto ? viewMode : 'single';
  const blinkPhoto = blinkShowingRef && referencePhoto ? referencePhoto : activePhoto;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050608]/95 backdrop-blur-sm flex flex-col animate-fp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="So sánh và đánh giá ảnh"
    >
      {/* Top toolbar */}
      <div className="h-14 px-4 md:px-5 border-b border-[#1F2229] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {groupInfo && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#F2B705] font-mono tabular-nums shrink-0 pr-2 border-r border-[#242832]">
              <span>
                Nhóm {groupInfo.index + 1}/{groupInfo.total}
              </span>
            </div>
          )}
          <span className="font-mono text-xs text-[#9CA3AF] tabular-nums shrink-0">
            {activeIndex + 1} / {photos.length}
          </span>
          <h2 className="text-sm font-medium text-[#F4F4F6] truncate">{activePhoto.name}</h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {referencePhoto && (
            <div className="hidden sm:flex items-center p-0.5 rounded-md bg-[#13161C] border border-[#242832]">
              <button
                type="button"
                onClick={() => setViewMode('split')}
                className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  effectiveViewMode === 'split'
                    ? 'bg-[#262B36] text-[#F2B705]'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                2 ảnh
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('blink');
                  setBlinkShowingRef(false);
                }}
                title="Chồng ảnh tại đúng 1 vị trí — giữ phím Space để nháy sang ảnh chuẩn"
                className={`px-2.5 py-1 rounded text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  effectiveViewMode === 'blink'
                    ? 'bg-[#262B36] text-[#F2B705]'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Chồng ảnh
              </button>
              <button
                type="button"
                onClick={() => setViewMode('single')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  effectiveViewMode === 'single'
                    ? 'bg-[#262B36] text-[#F4F4F6]'
                    : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                }`}
              >
                1 ảnh
              </button>
            </div>
          )}

          {/* Synchronized zoom controls */}
          <div className="flex items-center gap-1 bg-[#13161C] border border-[#242832] rounded-md px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoomLevel((z) => (z === 3 ? 2 : 1))}
              disabled={zoomLevel === 1}
              aria-label="Thu nhỏ"
              className="p-1 rounded text-[#9CA3AF] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={cycleZoom}
              className="px-1.5 text-[11px] font-mono tabular-nums text-[#D4D7DE] hover:text-[#F2B705] cursor-pointer whitespace-nowrap"
              title="Phím Z để đổi mức phóng (kéo chuột để soi đồng bộ cả 2 ảnh)"
            >
              {zoomLevel * 100}%
            </button>
            <button
              type="button"
              onClick={() => setZoomLevel((z) => (z === 1 ? 2 : 3))}
              disabled={zoomLevel === 3}
              aria-label="Phóng to"
              className="p-1 rounded text-[#9CA3AF] hover:text-[#F4F4F6] disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoomLevel > 1 && (pan.x !== 0 || pan.y !== 0) && (
              <button
                type="button"
                onClick={() => setPan({ x: 0, y: 0 })}
                title="Đưa về giữa"
                className="p-1 rounded text-[#9CA3AF] hover:text-[#F2B705] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleAutoAdvance}
            title="Tự động chuyển sang ảnh/nhóm tiếp theo sau khi bấm P, D, B, G hoặc A"
            className={`hidden md:inline-flex px-2.5 py-1.5 rounded-md text-xs font-medium items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
              autoAdvance
                ? 'bg-[#F2B705]/15 border-[#F2B705]/50 text-[#F2B705]'
                : 'bg-[#13161C] border-[#242832] text-[#9CA3AF] hover:text-[#F4F4F6]'
            }`}
          >
            <SkipForward className="w-3.5 h-3.5" />
            Tự chuyển
          </button>

          {activePhoto.webViewLink && (
            <a
              href={activePhoto.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden lg:inline-flex px-2.5 py-1.5 rounded-md text-xs font-medium text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1A1D23] items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Mở Drive
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 rounded-md text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1A1D23] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main viewport + right inspector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left column: Image comparison canvas + bottom filmstrip */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="flex-1 relative min-h-0 flex items-center justify-center p-4 gap-4 overflow-hidden select-none">
            {/* Prev/Next buttons */}
            {activeIndex > 0 && (
              <button
                type="button"
                onClick={() => onSelectPhoto(photos[activeIndex - 1].id)}
                aria-label="Ảnh trước"
                className="absolute left-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-[#14161B]/85 border border-[#2C313C] text-[#F4F4F6] hover:bg-[#222630] cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {activeIndex < photos.length - 1 && (
              <button
                type="button"
                onClick={() => onSelectPhoto(photos[activeIndex + 1].id)}
                aria-label="Ảnh tiếp theo"
                className="absolute right-3 top-1/2 -translate-y-1/2 z-20 p-2.5 rounded-full bg-[#14161B]/85 border border-[#2C313C] text-[#F4F4F6] hover:bg-[#222630] cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            {effectiveViewMode === 'split' && referencePhoto ? (
              <div className="w-full h-full grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                <div className="flex flex-col h-full min-h-0 gap-2">
                  <div className="text-xs text-[#34D399] flex items-center justify-between px-1">
                    <span className="truncate">Ảnh chuẩn · {referencePhoto.name}</span>
                    {referencePhoto.sharpnessScore !== undefined && (
                      <span className="font-mono tabular-nums shrink-0 ml-2">
                        Nét {referencePhoto.sharpnessScore.toFixed(1)}/10
                      </span>
                    )}
                  </div>
                  <div
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onDoubleClick={cycleZoom}
                    className={`relative flex-1 min-h-0 rounded-lg overflow-hidden bg-[#0E1013] border border-[#10B981]/50 flex items-center justify-center ${
                      zoomLevel > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
                    }`}
                  >
                    {refImgLoading && (
                      <Loader2 className="w-6 h-6 text-[#34D399] animate-spin absolute" />
                    )}
                    <img
                      src={getHighResSrc(referencePhoto, token) || undefined}
                      alt={referencePhoto.name}
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onLoad={() => setRefImgLoading(false)}
                      onError={() => setRefImgLoading(false)}
                      style={imgTransformStyle}
                      onClick={() => {
                        if (zoomLevel === 1) setZoomLevel(2);
                      }}
                      className={`max-w-full max-h-full object-contain transition-opacity duration-200 ${
                        refImgLoading ? 'opacity-0' : 'opacity-100'
                      }`}
                    />
                  </div>
                </div>

                <div className="flex flex-col h-full min-h-0 gap-2">
                  <div className="text-xs text-[#F2B705] flex items-center justify-between px-1">
                    <span className="truncate">Ảnh đang xem · {activePhoto.name}</span>
                    {activePhoto.sharpnessScore !== undefined && (
                      <span className="font-mono tabular-nums shrink-0 ml-2">
                        Nét {activePhoto.sharpnessScore.toFixed(1)}/10
                      </span>
                    )}
                  </div>
                  <div
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onDoubleClick={cycleZoom}
                    className={`relative flex-1 min-h-0 rounded-lg overflow-hidden bg-[#0E1013] border border-[#F2B705]/50 flex items-center justify-center ${
                      zoomLevel > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
                    }`}
                  >
                    {activeImgLoading && (
                      <Loader2 className="w-6 h-6 text-[#F2B705] animate-spin absolute" />
                    )}
                    <img
                      src={getHighResSrc(activePhoto, token) || undefined}
                      alt={activePhoto.name}
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onLoad={() => setActiveImgLoading(false)}
                      onError={() => setActiveImgLoading(false)}
                      style={imgTransformStyle}
                      onClick={() => {
                        if (zoomLevel === 1) setZoomLevel(2);
                      }}
                      className={`max-w-full max-h-full object-contain transition-opacity duration-200 ${
                        activeImgLoading ? 'opacity-0' : 'opacity-100'
                      }`}
                    />
                  </div>
                </div>
              </div>
            ) : effectiveViewMode === 'blink' && referencePhoto ? (
              <div className="w-full h-full flex flex-col gap-2">
                <div className="flex items-center justify-between px-1 text-xs">
                  <span className={blinkShowingRef ? 'text-[#34D399] font-medium' : 'text-[#F2B705] font-medium'}>
                    {blinkShowingRef
                      ? `Đang hiển thị Ảnh chuẩn · ${referencePhoto.name}`
                      : `Đang hiển thị Ảnh đang xem · ${activePhoto.name}`}
                  </span>
                  <button
                    type="button"
                    onMouseDown={() => setBlinkShowingRef(true)}
                    onMouseUp={() => setBlinkShowingRef(false)}
                    onMouseLeave={() => setBlinkShowingRef(false)}
                    onTouchStart={() => setBlinkShowingRef(true)}
                    onTouchEnd={() => setBlinkShowingRef(false)}
                    className="px-2.5 py-1 rounded bg-[#1A1D24] border border-[#2C313C] text-[#D4D7DE] hover:border-[#F2B705] cursor-pointer"
                  >
                    Giữ chuột / Space để nháy sang ảnh chuẩn
                  </button>
                </div>
                <div
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onDoubleClick={cycleZoom}
                  className={`relative flex-1 min-h-0 rounded-lg overflow-hidden bg-[#0E1013] border flex items-center justify-center ${
                    blinkShowingRef ? 'border-[#10B981]' : 'border-[#F2B705]/60'
                  } ${zoomLevel > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'}`}
                >
                  <img
                    src={getHighResSrc(blinkPhoto, token) || undefined}
                    alt={blinkPhoto.name}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    style={imgTransformStyle}
                    onClick={() => {
                      if (zoomLevel === 1) setZoomLevel(2);
                    }}
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
              </div>
            ) : (
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={cycleZoom}
                className={`relative w-full h-full flex items-center justify-center overflow-hidden ${
                  zoomLevel > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
                }`}
              >
                {activeImgLoading && (
                  <Loader2 className="w-7 h-7 text-[#F2B705] animate-spin absolute" />
                )}
                <img
                  src={getHighResSrc(activePhoto, token) || undefined}
                  alt={activePhoto.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onLoad={() => setActiveImgLoading(false)}
                  onError={() => setActiveImgLoading(false)}
                  style={imgTransformStyle}
                  onClick={() => {
                    if (zoomLevel === 1) setZoomLevel(2);
                  }}
                  className={`rounded-md max-w-full max-h-full object-contain transition-opacity duration-200 ${
                    activeImgLoading ? 'opacity-0' : 'opacity-100'
                  }`}
                />
              </div>
            )}
          </div>

          {/* Bottom filmstrip for 1-click jumping across burst photos */}
          {photos.length > 1 && (
            <div className="h-20 px-4 border-t border-[#1F2229] bg-[#0B0D10] flex items-center gap-2 overflow-x-auto shrink-0">
              {filmstripPhotos.map((fp) => {
                const isActive = fp.id === activePhoto.id;
                const isRef = fp.id === referencePhoto?.id;
                const thumbSrc = getThumbnailSrc(fp, token);
                const statusBar =
                  fp.mark === 'keep'
                    ? 'bg-[#10B981]'
                    : fp.mark === 'duplicate'
                      ? 'bg-[#F2B705]'
                      : fp.mark === 'blurry'
                        ? 'bg-[#F43F5E]'
                        : 'bg-transparent';
                return (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => onSelectPhoto(fp.id)}
                    title={`${fp.name}${fp.sharpnessScore !== undefined ? ` · Nét ${fp.sharpnessScore.toFixed(1)}` : ''}`}
                    className={`relative h-14 aspect-[4/3] rounded overflow-hidden shrink-0 border transition-all cursor-pointer ${
                      isActive
                        ? 'border-[#F2B705] ring-2 ring-[#F2B705]/70 scale-[1.03]'
                        : isRef
                          ? 'border-[#10B981]/80 opacity-95'
                          : 'border-[#262930] opacity-65 hover:opacity-100'
                    }`}
                  >
                    {thumbSrc && (
                      <img
                        src={thumbSrc}
                        alt={fp.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span className={`absolute inset-x-0 bottom-0 h-1 ${statusBar}`} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-[#1F2229] bg-[#101216] p-5 flex flex-col gap-5 overflow-y-auto shrink-0">
          {/* Group triage quick switcher */}
          {groupInfo && (onPrevGroup || onNextGroup) && (
            <div className="flex flex-col gap-2 pb-4 border-b border-[#1F2229]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F2B705] truncate">
                  {groupInfo.title}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#8E95A2] shrink-0">
                  {groupInfo.index + 1}/{groupInfo.total}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!onPrevGroup}
                  onClick={onPrevGroup}
                  className="h-8 px-2.5 rounded bg-[#171A20] border border-[#262A33] text-xs text-[#D4D7DE] hover:border-[#F2B705] disabled:opacity-35 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Nhóm trước
                </button>
                <button
                  type="button"
                  disabled={!onNextGroup}
                  onClick={onNextGroup}
                  className="h-8 px-2.5 rounded bg-[#171A20] border border-[#262A33] text-xs text-[#F2B705] hover:border-[#F2B705] disabled:opacity-35 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  Nhóm tiếp (N)
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Marking buttons */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-medium text-[#8E95A2]">Đánh dấu nhanh (P / D / B)</h3>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handleMarkWithAdvance('keep')}
                className={`py-2 px-2 rounded-md text-xs font-medium flex flex-col items-center gap-1 border transition-colors cursor-pointer ${
                  activePhoto.mark === 'keep'
                    ? 'bg-[#10B981]/20 border-[#10B981] text-[#34D399]'
                    : 'bg-[#171A20] border-[#262A33] text-[#A1A7B3] hover:text-[#F4F4F6]'
                }`}
              >
                <Check className="w-4 h-4" />
                Giữ (P)
              </button>
              <button
                type="button"
                onClick={() => handleMarkWithAdvance('duplicate')}
                className={`py-2 px-2 rounded-md text-xs font-medium flex flex-col items-center gap-1 border transition-colors cursor-pointer ${
                  activePhoto.mark === 'duplicate'
                    ? 'bg-[#F2B705]/20 border-[#F2B705] text-[#F2B705]'
                    : 'bg-[#171A20] border-[#262A33] text-[#A1A7B3] hover:text-[#F4F4F6]'
                }`}
              >
                <Copy className="w-4 h-4" />
                Trùng (D)
              </button>
              <button
                type="button"
                onClick={() => handleMarkWithAdvance('blurry')}
                className={`py-2 px-2 rounded-md text-xs font-medium flex flex-col items-center gap-1 border transition-colors cursor-pointer ${
                  activePhoto.mark === 'blurry'
                    ? 'bg-[#F43F5E]/20 border-[#F43F5E] text-[#FB7185]'
                    : 'bg-[#171A20] border-[#262A33] text-[#A1A7B3] hover:text-[#F4F4F6]'
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
                Mờ (B)
              </button>
            </div>
            {onKeepOnlyInGroup && photos.length > 1 && (
              <button
                type="button"
                onClick={handleKeepOnlyWithAdvance}
                className="w-full py-2 px-3 rounded-md text-xs font-medium bg-[#10B981]/15 border border-[#10B981]/60 text-[#34D399] hover:bg-[#10B981]/25 transition-colors cursor-pointer"
              >
                Chỉ giữ tấm này {autoAdvance && onNextGroup ? '& qua nhóm tiếp (G)' : '(G)'}
              </button>
            )}
            {onKeepAllInGroup && photos.length > 1 && (
              <button
                type="button"
                onClick={handleKeepAllWithAdvance}
                className="w-full py-2 px-3 rounded-md text-xs font-medium bg-[#171A20] border border-[#2C313C] text-[#D4D7DE] hover:border-[#34D399] hover:text-[#34D399] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Không trùng — Giữ cả nhóm (A)
              </button>
            )}
          </div>

          {/* 3-axis comparison (chủ thể / bối cảnh / nội dung) when comparing side-by-side */}
          {referencePhoto &&
            (() => {
              const patch = verifyLocalPatchMatch(activePhoto, referencePhoto);
              const sameGroup =
                Boolean(activePhoto.groupId) && activePhoto.groupId === referencePhoto.groupId;
              const differsIn = activePhoto.differsIn;
              const aiVerifiedPair = activePhoto.aiAnalyzed && referencePhoto.aiAnalyzed;
              const subjectOk = aiVerifiedPair
                ? sameGroup && differsIn !== 'subject' && differsIn !== 'multiple'
                : patch?.subjectMatch ?? sameGroup;
              const settingOk = aiVerifiedPair
                ? sameGroup && differsIn !== 'setting' && differsIn !== 'multiple'
                : patch?.settingMatch ?? sameGroup;
              const contentOk = aiVerifiedPair
                ? sameGroup && differsIn !== 'content' && differsIn !== 'multiple'
                : patch?.contentMatch ?? sameGroup;

              const rows = [
                { label: 'Chủ thể', ok: subjectOk },
                { label: 'Bối cảnh', ok: settingOk },
                { label: 'Nội dung', ok: contentOk },
              ];

              return (
                <div className="pt-4 border-t border-[#1F2229] flex flex-col gap-2">
                  <h3 className="text-xs font-medium text-[#8E95A2]">
                    Đối chiếu với ảnh chuẩn {aiVerifiedPair ? '(AI)' : '(3 vùng)'}
                  </h3>
                  <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
                    {rows.map((row) => (
                      <div key={row.label} className="contents">
                        <dt className="text-[#7C8494]">{row.label}</dt>
                        <dd
                          className={`text-right font-medium ${
                            row.ok ? 'text-[#34D399]' : 'text-[#FB7185]'
                          }`}
                        >
                          {row.ok ? 'Trùng khớp' : 'Khác biệt'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              );
            })()}

          {/* Assessment (AI or free local Laplacian analysis) */}
          {(activePhoto.aiAnalyzed || activePhoto.sharpnessScore !== undefined) && (
            <div className="pt-4 border-t border-[#1F2229] flex flex-col gap-2.5">
              <h3 className="text-xs font-medium text-[#8E95A2]">
                {activePhoto.aiAnalyzed ? 'Đánh giá AI' : 'Phân tích độ nét & ánh sáng'}
              </h3>
              <dl className="grid grid-cols-2 gap-y-2 text-xs">
                <dt className="text-[#7C8494]">Độ nét</dt>
                <dd className="text-right font-mono tabular-nums text-[#F4F4F6]">
                  {activePhoto.sharpnessScore !== undefined
                    ? `${activePhoto.sharpnessScore.toFixed(1)} / 10`
                    : '—'}
                </dd>
                <dt className="text-[#7C8494]">Ánh sáng</dt>
                <dd className="text-right text-[#D4D7DE]">{activePhoto.exposureNote || '—'}</dd>
                <dt className="text-[#7C8494]">
                  {activePhoto.aiAnalyzed ? 'Tiêu cự / Mắt' : 'Nhận định nét'}
                </dt>
                <dd className="text-right text-[#D4D7DE]">{activePhoto.focusNote || '—'}</dd>
              </dl>
              {activePhoto.aiReason && (
                <p className="text-xs leading-relaxed text-[#C2C7D0] pt-1">
                  {activePhoto.aiReason}
                </p>
              )}
            </div>
          )}

          {/* Tag editor */}
          <div className="pt-4 border-t border-[#1F2229] flex flex-col gap-2.5">
            <h3 className="text-xs font-medium text-[#8E95A2]">Thẻ gắn tự động &amp; thủ công</h3>
            {activePhoto.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {activePhoto.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    title="Nhấn để xoá thẻ này"
                    className="px-2 py-1 rounded bg-[#1B1E25] text-[#D4D7DE] hover:bg-[#2A1A1D] hover:text-[#FCA5A5] text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>{tag}</span>
                    <X className="w-2.5 h-2.5 opacity-60" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#6B7280]">Chưa có thẻ nào.</p>
            )}

            <form onSubmit={handleAddTag} className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="Thêm thẻ mới..."
                className="flex-1 min-w-0 h-8 px-2.5 rounded bg-[#171A20] border border-[#262A33] text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F2B705]"
              />
              <button
                type="submit"
                className="h-8 px-2.5 rounded bg-[#222630] hover:bg-[#2D3240] text-[#F4F4F6] text-xs inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm
              </button>
            </form>
          </div>

          {/* Camera metadata */}
          <div className="pt-4 border-t border-[#1F2229] flex flex-col gap-2">
            <h3 className="text-xs font-medium text-[#8E95A2]">Thông số tệp &amp; máy ảnh</h3>
            <dl className="grid grid-cols-2 gap-y-2 text-xs">
              <dt className="text-[#7C8494]">Chụp lúc</dt>
              <dd className="text-right font-mono tabular-nums text-[#D4D7DE] text-[11px]">
                {activePhoto.captureLabel}
              </dd>
              <dt className="text-[#7C8494]">Dung lượng</dt>
              <dd className="text-right font-mono tabular-nums text-[#D4D7DE]">
                {formatFileSize(activePhoto.size)}
              </dd>
              {activePhoto.imageMediaMetadata?.cameraModel && (
                <>
                  <dt className="text-[#7C8494]">Máy ảnh</dt>
                  <dd className="text-right text-[#D4D7DE] truncate">
                    {activePhoto.imageMediaMetadata.cameraModel}
                  </dd>
                </>
              )}
              {activePhoto.imageMediaMetadata?.width &&
                activePhoto.imageMediaMetadata?.height && (
                  <>
                    <dt className="text-[#7C8494]">Kích thước</dt>
                    <dd className="text-right font-mono tabular-nums text-[#D4D7DE]">
                      {activePhoto.imageMediaMetadata.width} ×{' '}
                      {activePhoto.imageMediaMetadata.height}
                    </dd>
                  </>
                )}
              {activePhoto.imageMediaMetadata?.aperture && (
                <>
                  <dt className="text-[#7C8494]">Khẩu độ</dt>
                  <dd className="text-right font-mono tabular-nums text-[#D4D7DE]">
                    f/{activePhoto.imageMediaMetadata.aperture}
                  </dd>
                </>
              )}
              {activePhoto.imageMediaMetadata?.isoSpeed && (
                <>
                  <dt className="text-[#7C8494]">ISO</dt>
                  <dd className="text-right font-mono tabular-nums text-[#D4D7DE]">
                    {activePhoto.imageMediaMetadata.isoSpeed}
                  </dd>
                </>
              )}
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}
