import { useEffect, useState } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
  AlertTriangle,
  Columns2,
  Maximize2,
  ExternalLink,
  Plus,
  Loader2,
} from 'lucide-react';
import { DrivePhoto, MarkStatus } from '../types';
import { formatFileSize } from '../lib/drive';
import { getThumbnailSrc, verifyLocalPatchMatch } from '../lib/similarity';

interface CompareModalProps {
  photos: DrivePhoto[];
  activeId: string | null;
  referenceId?: string | null;
  token: string | null;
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
    return photo.thumbnailLink.replace(/=s\d+(-[a-zA-Z0-9]+)?$/, '=s1200');
  }
  return getThumbnailSrc(photo, token);
}

export function CompareModal({
  photos,
  activeId,
  referenceId,
  token,
  onClose,
  onSelectPhoto,
  onMark,
  onKeepOnlyInGroup,
  onUpdateTags,
}: CompareModalProps) {
  const [compareSideBySide, setCompareSideBySide] = useState(Boolean(referenceId));
  const [zoomed, setZoomed] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [activeImgLoading, setActiveImgLoading] = useState(true);
  const [refImgLoading, setRefImgLoading] = useState(true);

  const activeIndex = photos.findIndex((p) => p.id === activeId);
  const activePhoto = activeIndex >= 0 ? photos[activeIndex] : null;
  const referencePhoto =
    referenceId && referenceId !== activeId
      ? photos.find((p) => p.id === referenceId) || null
      : null;

  useEffect(() => {
    setCompareSideBySide(Boolean(referencePhoto));
    setActiveImgLoading(true);
    setRefImgLoading(true);
  }, [referencePhoto?.id, activeId]);

  useEffect(() => {
    if (!activePhoto) return;
    const handleKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && activeIndex < photos.length - 1) {
        onSelectPhoto(photos[activeIndex + 1].id);
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        onSelectPhoto(photos[activeIndex - 1].id);
      } else if (e.key.toLowerCase() === 'p') {
        onMark(activePhoto.id, activePhoto.mark === 'keep' ? 'unreviewed' : 'keep');
      } else if (e.key.toLowerCase() === 'd') {
        onMark(activePhoto.id, activePhoto.mark === 'duplicate' ? 'unreviewed' : 'duplicate');
      } else if (e.key.toLowerCase() === 'b') {
        onMark(activePhoto.id, activePhoto.mark === 'blurry' ? 'unreviewed' : 'blurry');
      } else if (e.key.toLowerCase() === 'g' && onKeepOnlyInGroup && photos.length > 1) {
        onKeepOnlyInGroup(activePhoto.id);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activePhoto, activeIndex, photos, onClose, onSelectPhoto, onMark, onKeepOnlyInGroup]);

  if (!activePhoto) return null;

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

  const showSplit = compareSideBySide && Boolean(referencePhoto);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050608]/95 backdrop-blur-sm flex flex-col animate-fp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="So sánh và đánh giá ảnh"
    >
      {/* Top toolbar */}
      <div className="h-14 px-5 border-b border-[#1F2229] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs text-[#9CA3AF] tabular-nums shrink-0">
            {activeIndex + 1} / {photos.length}
          </span>
          <h2 className="text-sm font-medium text-[#F4F4F6] truncate">{activePhoto.name}</h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {referencePhoto && (
            <button
              type="button"
              onClick={() => setCompareSideBySide((v) => !v)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                showSplit
                  ? 'bg-[#F2B705]/20 text-[#F2B705]'
                  : 'text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1A1D23]'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              So sánh 2 ảnh
            </button>
          )}
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              zoomed
                ? 'bg-[#262A34] text-[#F4F4F6]'
                : 'text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1A1D23]'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            {zoomed ? 'Thu gọn' : 'Phóng to'}
          </button>
          {activePhoto.webViewLink && (
            <a
              href={activePhoto.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-md text-xs font-medium text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1A1D23] inline-flex items-center gap-1.5 whitespace-nowrap"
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
        {/* Image comparison canvas */}
        <div className="flex-1 relative min-h-0 flex items-center justify-center p-4 gap-4 overflow-auto">
          {/* Prev/Next buttons */}
          {activeIndex > 0 && (
            <button
              type="button"
              onClick={() => onSelectPhoto(photos[activeIndex - 1].id)}
              aria-label="Ảnh trước"
              className="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-[#14161B]/85 border border-[#2C313C] text-[#F4F4F6] hover:bg-[#222630] cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {activeIndex < photos.length - 1 && (
            <button
              type="button"
              onClick={() => onSelectPhoto(photos[activeIndex + 1].id)}
              aria-label="Ảnh tiếp theo"
              className="absolute right-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-[#14161B]/85 border border-[#2C313C] text-[#F4F4F6] hover:bg-[#222630] cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {showSplit && referencePhoto ? (
            <div className="w-full h-full grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div className="flex flex-col h-full min-h-0 gap-2">
                <div className="text-xs text-[#34D399] flex items-center justify-between px-1">
                  <span>Ảnh chuẩn / Đẹp nhất nhóm · {referencePhoto.name}</span>
                  {referencePhoto.sharpnessScore !== undefined && (
                    <span className="font-mono tabular-nums">
                      Nét {referencePhoto.sharpnessScore.toFixed(1)}/10
                    </span>
                  )}
                </div>
                <div className="relative flex-1 min-h-0 rounded-lg overflow-hidden bg-[#0E1013] border border-[#10B981]/50 flex items-center justify-center">
                  {refImgLoading && (
                    <Loader2 className="w-6 h-6 text-[#34D399] animate-spin absolute" />
                  )}
                  <img
                    src={getHighResSrc(referencePhoto, token) || undefined}
                    alt={referencePhoto.name}
                    referrerPolicy="no-referrer"
                    onLoad={() => setRefImgLoading(false)}
                    onError={() => setRefImgLoading(false)}
                    className={`transition-all duration-300 ${
                      refImgLoading ? 'opacity-0' : 'opacity-100'
                    } ${
                      zoomed ? 'scale-150 cursor-zoom-out' : 'max-w-full max-h-full object-contain cursor-zoom-in'
                    }`}
                    onClick={() => setZoomed((z) => !z)}
                  />
                </div>
              </div>

              <div className="flex flex-col h-full min-h-0 gap-2">
                <div className="text-xs text-[#F2B705] flex items-center justify-between px-1">
                  <span>Ảnh đang xem · {activePhoto.name}</span>
                  {activePhoto.sharpnessScore !== undefined && (
                    <span className="font-mono tabular-nums">
                      Nét {activePhoto.sharpnessScore.toFixed(1)}/10
                    </span>
                  )}
                </div>
                <div className="relative flex-1 min-h-0 rounded-lg overflow-hidden bg-[#0E1013] border border-[#F2B705]/50 flex items-center justify-center">
                  {activeImgLoading && (
                    <Loader2 className="w-6 h-6 text-[#F2B705] animate-spin absolute" />
                  )}
                  <img
                    src={getHighResSrc(activePhoto, token) || undefined}
                    alt={activePhoto.name}
                    referrerPolicy="no-referrer"
                    onLoad={() => setActiveImgLoading(false)}
                    onError={() => setActiveImgLoading(false)}
                    className={`transition-all duration-300 ${
                      activeImgLoading ? 'opacity-0' : 'opacity-100'
                    } ${
                      zoomed ? 'scale-150 cursor-zoom-out' : 'max-w-full max-h-full object-contain cursor-zoom-in'
                    }`}
                    onClick={() => setZoomed((z) => !z)}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="relative w-full h-full flex items-center justify-center">
              {activeImgLoading && (
                <Loader2 className="w-7 h-7 text-[#F2B705] animate-spin absolute" />
              )}
              <img
                src={getHighResSrc(activePhoto, token) || undefined}
                alt={activePhoto.name}
                referrerPolicy="no-referrer"
                onLoad={() => setActiveImgLoading(false)}
                onError={() => setActiveImgLoading(false)}
                onClick={() => setZoomed((z) => !z)}
                className={`rounded-md transition-all duration-300 ${
                  activeImgLoading ? 'opacity-0' : 'opacity-100'
                } ${
                  zoomed
                    ? 'scale-150 cursor-zoom-out'
                    : 'max-w-full max-h-full object-contain cursor-zoom-in'
                }`}
              />
            </div>
          )}
        </div>

        {/* Right Inspector Sidebar */}
        <aside className="w-full lg:w-80 border-t lg:border-t-0 lg:border-l border-[#1F2229] bg-[#101216] p-5 flex flex-col gap-5 overflow-y-auto shrink-0">
          {/* Marking buttons */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-medium text-[#8E95A2]">Đánh dấu (phím tắt P / D / B)</h3>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onMark(activePhoto.id, activePhoto.mark === 'keep' ? 'unreviewed' : 'keep')
                }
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
                onClick={() =>
                  onMark(
                    activePhoto.id,
                    activePhoto.mark === 'duplicate' ? 'unreviewed' : 'duplicate'
                  )
                }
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
                onClick={() =>
                  onMark(activePhoto.id, activePhoto.mark === 'blurry' ? 'unreviewed' : 'blurry')
                }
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
                onClick={() => onKeepOnlyInGroup(activePhoto.id)}
                className="w-full py-2 px-3 rounded-md text-xs font-medium bg-[#10B981]/15 border border-[#10B981]/60 text-[#34D399] hover:bg-[#10B981]/25 transition-colors cursor-pointer"
              >
                Chỉ giữ duy nhất tấm này trong nhóm (G)
              </button>
            )}
          </div>

          {/* 3-axis comparison (chủ thể / bối cảnh / nội dung) when comparing side-by-side */}
          {showSplit && referencePhoto && (() => {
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
            <h3 className="text-xs font-medium text-[#8E95A2]">Thẻ gắn tự động & thủ công</h3>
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
            <h3 className="text-xs font-medium text-[#8E95A2]">Thông số tệp & máy ảnh</h3>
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
