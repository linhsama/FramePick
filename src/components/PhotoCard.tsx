import { useState } from 'react';
import { Check, Copy, AlertTriangle, Maximize2, Image as ImageIcon, Folder } from 'lucide-react';
import { DrivePhoto, MarkStatus } from '../types';
import { computeBurstQualityScore, getThumbnailSrc } from '../lib/similarity';

interface PhotoCardProps {
  photo: DrivePhoto;
  token: string | null;
  selected?: boolean;
  onToggleSelect?: (photoId: string, shiftKey?: boolean) => void;
  onMark: (photoId: string, mark: MarkStatus) => void;
  onOpenCompare: (photoId: string) => void;
  onCompareWithAnchor?: (photoId: string, anchorId: string) => void;
  onKeepOnlyInGroup?: (photoId: string) => void;
  isBestSuggestion?: boolean;
  maxGroupBytes?: number;
  focused?: boolean;
  compact?: boolean;
  dimFlagged?: boolean;
}

export function PhotoCard({
  photo,
  token,
  selected = false,
  onToggleSelect,
  onMark,
  onOpenCompare,
  onCompareWithAnchor,
  onKeepOnlyInGroup,
  isBestSuggestion,
  maxGroupBytes = 0,
  focused = false,
  compact = false,
  dimFlagged = true,
}: PhotoCardProps) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [imgLoaded, setImgLoaded] = useState(false);

  const primarySrc = getThumbnailSrc(photo, token);
  const proxySrc =
    photo.source !== 'local' && token
      ? `/api/drive/thumbnail?fileId=${encodeURIComponent(photo.id)}&size=480&token=${encodeURIComponent(token)}`
      : null;

  const imgSrc =
    fallbackLevel === 0 ? primarySrc : fallbackLevel === 1 ? proxySrc : null;

  const handleImgError = () => {
    setImgLoaded(false);
    if (fallbackLevel === 0 && proxySrc && primarySrc !== proxySrc) {
      setFallbackLevel(1);
    } else {
      setFallbackLevel(2);
    }
  };

  const borderClass = focused
    ? 'border-[#F2B705] ring-2 ring-[#F2B705]/80'
    : selected
      ? 'border-[#3B82F6] ring-1 ring-[#3B82F6]/60'
      : photo.mark === 'keep'
        ? 'border-[#10B981]/80'
        : photo.mark === 'duplicate'
          ? 'border-[#F2B705]/45'
          : photo.mark === 'blurry'
            ? 'border-[#F43F5E]/55'
            : 'border-[#262930] hover:border-[#3F4552]';

  const isFlagged = photo.mark === 'duplicate' || photo.mark === 'blurry';
  const dimClass =
    dimFlagged && isFlagged && !focused && !selected
      ? 'opacity-75 hover:opacity-100'
      : 'opacity-100';

  const statusMeta =
    photo.mark === 'keep'
      ? { label: 'Giữ lại', color: 'text-[#34D399]', icon: Check }
      : photo.mark === 'duplicate'
        ? { label: 'Trùng lặp', color: 'text-[#F2B705]', icon: Copy }
        : photo.mark === 'blurry'
          ? { label: 'Mờ / Lỗi', color: 'text-[#FB7185]', icon: AlertTriangle }
          : null;

  const hasQuality = photo.sharpnessScore !== undefined;
  const totalScore = hasQuality
    ? Math.max(
        1,
        Math.min(10, Math.round(computeBurstQualityScore(photo, maxGroupBytes || photo.size) * 10) / 10)
      )
    : null;

  const metricParts: string[] = [];
  if (totalScore !== null) metricParts.push(`Điểm ${totalScore.toFixed(1)}`);
  if (photo.sharpnessScore !== undefined) metricParts.push(`Nét ${photo.sharpnessScore.toFixed(1)}`);
  if (photo.exposureNote && !compact) metricParts.push(photo.exposureNote);

  const visibleTags = photo.tags.slice(0, 3);

  return (
    <article
      data-photo-id={photo.id}
      className={`group rounded-lg bg-[#14161A] border transition-all duration-150 overflow-hidden flex flex-col ${borderClass} ${dimClass}`}
    >
      {/* Thumbnail container */}
      <div className="relative aspect-[4/3] w-full bg-[#0E1013] overflow-hidden">
        <button
          type="button"
          onClick={(e) => {
            if (e.shiftKey && onToggleSelect) {
              e.preventDefault();
              onToggleSelect(photo.id, true);
              return;
            }
            onOpenCompare(photo.id);
          }}
          className="w-full h-full block text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F2B705]"
        >
          {imgSrc ? (
            <>
              {!imgLoaded && <div className="absolute inset-0 fp-shimmer" aria-hidden="true" />}
              <img
                src={imgSrc}
                alt={photo.name}
                loading="lazy"
                referrerPolicy="no-referrer"
                onLoad={() => setImgLoaded(true)}
                onError={handleImgError}
                className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                  imgLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center bg-gradient-to-br from-[#191C22] to-[#0F1115]">
              <ImageIcon className="w-7 h-7 text-[#4B5563]" />
              <span className="text-[11px] text-[#6B7280] line-clamp-1">{photo.name}</span>
            </div>
          )}
        </button>

        {/* Selection checkbox (supports Shift+Click range selection) */}
        {onToggleSelect && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(photo.id, e.shiftKey);
            }}
            title="Chọn ảnh (Giữ Shift + Click để chọn cả khoảng)"
            aria-label={selected ? `Bỏ chọn ${photo.name}` : `Chọn ${photo.name}`}
            aria-pressed={selected}
            className={`absolute top-2 left-2 z-10 w-6 h-6 rounded flex items-center justify-center border transition-colors cursor-pointer ${
              selected
                ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                : 'bg-black/55 border-white/40 text-transparent hover:border-white group-hover:bg-black/75'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Scrim overlay strictly for readable bottom indicators */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />

        <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-2 text-[11px]">
          <span
            className={`font-medium truncate ${
              isBestSuggestion || photo.mark === 'keep'
                ? 'text-[#34D399]'
                : photo.mark === 'blurry'
                  ? 'text-[#FB7185]'
                  : photo.mark === 'duplicate'
                    ? 'text-[#F2B705]'
                    : 'text-[#F4F4F6]'
            }`}
          >
            {isBestSuggestion
              ? photo.aiAnalyzed
                ? '#1 AI chọn đẹp nhất'
                : '#1 Đẹp nhất nhóm'
              : statusMeta
                ? statusMeta.label
                : ''}
          </span>
          <span className="inline-flex items-center gap-1 text-[#D1D5DB] opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            <Maximize2 className="w-3 h-3" />
            Soi
          </span>
        </div>
      </div>

      {/* Unboxed clean metadata & minimal actions */}
      <div className={`${compact ? 'p-2 gap-1' : 'p-3 gap-1.5'} flex flex-col flex-1`}>
        <div className="flex items-start justify-between gap-2">
          <h3
            title={photo.name}
            className={`${compact ? 'text-[12px]' : 'text-[13px]'} font-medium text-[#F4F4F6] truncate leading-snug`}
          >
            {photo.name}
          </h3>
          {statusMeta && (
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-medium shrink-0 ${statusMeta.color}`}
              title={statusMeta.label}
            >
              <statusMeta.icon className="w-3 h-3" />
            </span>
          )}
        </div>

        {/* Transparent quality breakdown */}
        <div className="text-[11px] text-[#A1A7B3] font-mono tabular-nums truncate">
          {metricParts.length > 0 ? metricParts.join(' · ') : photo.captureLabel}
        </div>

        {/* Unboxed inline tags when present (zero-pill discipline) */}
        {!compact && visibleTags.length > 0 && (
          <div className="text-[11px] text-[#7C8494] truncate" title={photo.tags.join(' · ')}>
            {visibleTags.join(' · ')}
          </div>
        )}

        {/* Explicit duplicate relationship link (only on duplicates) */}
        {photo.duplicateOfId && photo.duplicateOfName && (
          <button
            type="button"
            onClick={() =>
              onCompareWithAnchor
                ? onCompareWithAnchor(photo.id, photo.duplicateOfId!)
                : onOpenCompare(photo.id)
            }
            title={`Nhấn để so sánh cạnh nhau với ${photo.duplicateOfName}`}
            className="text-left text-[11px] text-[#F2B705] hover:text-[#FCD34D] truncate inline-flex items-center gap-1 cursor-pointer"
          >
            <Copy className="w-3 h-3 shrink-0" />
            <span className="truncate font-mono tabular-nums">
              Trùng {photo.similarityToBest ? `${photo.similarityToBest}% · ` : ''}
              {photo.duplicateOfName}
            </span>
          </button>
        )}

        {/* Assigned folder label */}
        {photo.folderLabel && (
          <div className="inline-flex items-center gap-1 text-[11px] text-[#60A5FA] truncate">
            <Folder className="w-3 h-3 shrink-0" />
            <span className="truncate">{photo.folderLabel}</span>
          </div>
        )}

        {/* Action row: 1-click keeper in burst group, 3 compact toggles in grid */}
        <div className="mt-auto pt-2 border-t border-[#22252C]">
          {onKeepOnlyInGroup ? (
            <button
              type="button"
              onClick={() => onKeepOnlyInGroup(photo.id)}
              className={`w-full py-1.5 rounded text-[11px] font-medium transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                photo.mark === 'keep'
                  ? 'bg-[#10B981]/20 text-[#34D399]'
                  : 'bg-[#1B1E26] text-[#D4D7DE] hover:bg-[#10B981]/15 hover:text-[#34D399]'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              {photo.mark === 'keep' ? 'Đang giữ tấm này' : 'Chọn tấm này'}
            </button>
          ) : (
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => onMark(photo.id, photo.mark === 'keep' ? 'unreviewed' : 'keep')}
                className={`py-1.5 rounded text-[11px] font-medium transition-all active:scale-[0.97] cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                  photo.mark === 'keep'
                    ? 'bg-[#10B981]/20 text-[#34D399]'
                    : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#F4F4F6]'
                }`}
              >
                <Check className="w-3 h-3 shrink-0" />
                {!compact && 'Giữ'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onMark(photo.id, photo.mark === 'duplicate' ? 'unreviewed' : 'duplicate')
                }
                className={`py-1.5 rounded text-[11px] font-medium transition-all active:scale-[0.97] cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                  photo.mark === 'duplicate'
                    ? 'bg-[#F2B705]/20 text-[#F2B705]'
                    : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#F4F4F6]'
                }`}
              >
                <Copy className="w-3 h-3 shrink-0" />
                {!compact && 'Trùng'}
              </button>
              <button
                type="button"
                onClick={() => onMark(photo.id, photo.mark === 'blurry' ? 'unreviewed' : 'blurry')}
                className={`py-1.5 rounded text-[11px] font-medium transition-all active:scale-[0.97] cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                  photo.mark === 'blurry'
                    ? 'bg-[#F43F5E]/20 text-[#FB7185]'
                    : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#F4F4F6]'
                }`}
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                {!compact && 'Mờ'}
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
