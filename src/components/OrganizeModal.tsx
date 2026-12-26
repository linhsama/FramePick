import { useEffect, useState } from 'react';
import { X, FolderPlus, Copy, Link2, ShieldCheck } from 'lucide-react';
import { DriveFolderInfo, OrganizeMode } from '../types';

export interface LabelBucketSummary {
  label: string;
  count: number;
}

export interface OrganizeRequest {
  folderName: string;
  mode: OrganizeMode;
  includeCustomLabels: boolean;
  includeKeepFolder: boolean;
  includeFlaggedFolder: boolean;
  writeTags: boolean;
  applyPrefix: boolean;
  placeInsideSource: boolean;
}

interface OrganizeModalProps {
  open: boolean;
  folder: DriveFolderInfo;
  customLabels: LabelBucketSummary[];
  keepCount: number;
  duplicateCount: number;
  blurryCount: number;
  onClose: () => void;
  onSubmit: (req: OrganizeRequest) => void;
}

export function OrganizeModal({
  open,
  folder,
  customLabels,
  keepCount,
  duplicateCount,
  blurryCount,
  onClose,
  onSubmit,
}: OrganizeModalProps) {
  const flaggedCount = duplicateCount + blurryCount;
  const hasCustom = customLabels.length > 0;

  const [folderName, setFolderName] = useState(`${folder.name}_FramePick`);
  const [mode, setMode] = useState<OrganizeMode>('copy');
  const [includeCustomLabels, setIncludeCustomLabels] = useState(hasCustom);
  const [includeKeepFolder, setIncludeKeepFolder] = useState(!hasCustom && keepCount > 0);
  const [includeFlaggedFolder, setIncludeFlaggedFolder] = useState(!hasCustom && flaggedCount > 0);
  const [writeTags, setWriteTags] = useState(false);
  const [applyPrefix, setApplyPrefix] = useState(false);
  const [placeInsideSource, setPlaceInsideSource] = useState(false);

  useEffect(() => {
    if (open) {
      setFolderName(`${folder.name}_FramePick`);
      setMode('copy');
      setWriteTags(false);
      setApplyPrefix(false);
      setPlaceInsideSource(false);
    }
  }, [open, folder.name]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const canProceed =
    folderName.trim().length > 0 &&
    ((includeCustomLabels && hasCustom) ||
      (includeKeepFolder && keepCount > 0) ||
      (includeFlaggedFolder && flaggedCount > 0));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canProceed) return;
    onSubmit({
      folderName: folderName.trim(),
      mode,
      includeCustomLabels,
      includeKeepFolder,
      includeFlaggedFolder,
      writeTags,
      applyPrefix,
      placeInsideSource: placeInsideSource && Boolean(folder.canAddChildren),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Gán nhãn vào thư mục trên Google Drive"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-[#14161A] border border-[#262930] overflow-hidden flex flex-col max-h-[90vh] shadow-2xl animate-fp-modal"
      >
        <div className="px-6 py-4 border-b border-[#22252C] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FolderPlus className="w-4 h-4 text-[#F2B705]" />
            <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
              Gán nhãn vào thư mục riêng trên Drive
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F4F4F6] hover:bg-[#1E2128] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto flex flex-col gap-5 text-sm">
          {/* Safety assurance */}
          <div className="flex items-start gap-2.5 text-xs text-[#A7F3D0] bg-[#0F211B] border border-[#1E4B3B] rounded-lg px-3.5 py-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              An toàn tuyệt đối: mặc định <strong>chỉ sao chép độc lập</strong> sang thư mục mới —{' '}
              <strong>không đánh dấu, không ghi đè, không xoá và không di chuyển</strong> bất kỳ ảnh
              gốc nào.
            </span>
          </div>

          {/* Folder name */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="target-folder-name" className="text-xs font-medium text-[#A1A7B3]">
              Tên thư mục tổng mới
            </label>
            <input
              id="target-folder-name"
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              className="h-10 px-3 rounded-md bg-[#0E1013] border border-[#2C313C] text-sm text-[#F4F4F6] focus:outline-none focus:border-[#F2B705]"
            />
          </div>

          {/* Mode selector — strictly non-destructive */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-[#A1A7B3]">Phương thức đưa vào thư mục</span>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setMode('copy')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer flex items-start gap-3 ${
                  mode === 'copy'
                    ? 'border-[#F2B705] bg-[#F2B705]/10'
                    : 'border-[#262930] bg-[#101216] hover:border-[#3A3F4B]'
                }`}
              >
                <Copy className="w-4 h-4 text-[#F2B705] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F4F4F6]">
                    Sao chép độc lập (Mặc định)
                  </div>
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                    Chỉ tạo bản sao riêng sang thư mục mới — không đánh dấu hay ghi đè ảnh gốc.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('shortcut')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer flex items-start gap-3 ${
                  mode === 'shortcut'
                    ? 'border-[#F2B705] bg-[#F2B705]/10'
                    : 'border-[#262930] bg-[#101216] hover:border-[#3A3F4B]'
                }`}
              >
                <Link2 className="w-4 h-4 text-[#60A5FA] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#F4F4F6]">Tạo lối tắt</div>
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                    Không tốn thêm dung lượng Drive, vẫn giữ nguyên 100% ảnh gốc tại link cũ.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Which label/mark folders */}
          <div className="flex flex-col gap-2.5 pt-2 border-t border-[#22252C]">
            <span className="text-xs font-medium text-[#A1A7B3]">Thư mục con sẽ tạo</span>

            {hasCustom && (
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCustomLabels}
                  onChange={(e) => setIncludeCustomLabels(e.target.checked)}
                  className="mt-1 accent-[#F2B705]"
                />
                <span className="text-xs text-[#D4D7DE]">
                  <strong className="text-[#F4F4F6]">Theo nhãn thư mục đã gán</strong>{' '}
                  <span className="text-[#8E95A2]">
                    ({customLabels.map((b) => `${b.label}: ${b.count}`).join(' · ')})
                  </span>
                </span>
              </label>
            )}

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeKeepFolder}
                disabled={keepCount === 0}
                onChange={(e) => setIncludeKeepFolder(e.target.checked)}
                className="mt-1 accent-[#F2B705]"
              />
              <span className="text-xs text-[#D4D7DE]">
                <strong className="text-[#F4F4F6]">01_Anh_Dep_Giu_Lai</strong>{' '}
                <span className="text-[#8E95A2] font-mono tabular-nums">({keepCount} ảnh)</span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFlaggedFolder}
                disabled={flaggedCount === 0}
                onChange={(e) => setIncludeFlaggedFolder(e.target.checked)}
                className="mt-1 accent-[#F2B705]"
              />
              <span className="text-xs text-[#D4D7DE]">
                <strong className="text-[#F4F4F6]">02_Anh_Trung_Lap_Da_Loc</strong>{' '}
                <span className="text-[#8E95A2] font-mono tabular-nums">
                  ({duplicateCount} trùng lặp · {blurryCount} mờ)
                </span>
              </span>
            </label>
          </div>

          {/* Additional options */}
          <div className="flex flex-col gap-2.5 pt-2 border-t border-[#22252C]">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={writeTags}
                onChange={(e) => setWriteTags(e.target.checked)}
                className="mt-1 accent-[#F2B705]"
              />
              <span className="text-xs text-[#D4D7DE]">
                Ghi nhãn và thẻ AI vào phần mô tả (Description) của bản sao / lối tắt
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={applyPrefix}
                onChange={(e) => setApplyPrefix(e.target.checked)}
                className="mt-1 accent-[#F2B705]"
              />
              <span className="text-xs text-[#D4D7DE]">
                Thêm tiền tố trạng thái vào tên bản sao/lối tắt ([GIU], [TRUNG], [MO])
              </span>
            </label>

            {folder.canAddChildren && (
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={placeInsideSource}
                  onChange={(e) => setPlaceInsideSource(e.target.checked)}
                  className="mt-1 accent-[#F2B705]"
                />
                <span className="text-xs text-[#D4D7DE]">
                  Tạo ngay trong &ldquo;{folder.name}&rdquo; (bỏ chọn để lưu ở Drive của tôi)
                </span>
              </label>
            )}
          </div>

          {/* Inline execution preview so user confirms once cleanly */}
          {canProceed && (
            <div className="rounded-lg bg-[#0E1014] border border-[#242832] px-3.5 py-2.5 text-[11px] text-[#A1A7B3] flex items-center justify-between gap-2">
              <span>
                Vị trí:{' '}
                <strong className="text-[#F4F4F6]">
                  {placeInsideSource && folder.canAddChildren
                    ? `Trong "${folder.name}"`
                    : 'Drive của tôi'}
                </strong>
              </span>
              <span className="font-mono tabular-nums text-[#F2B705] shrink-0">
                {mode === 'shortcut' ? 'Lối tắt' : 'Sao chép'}
              </span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#22252C] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-md text-xs font-medium text-[#A1A7B3] hover:text-[#F4F4F6] hover:bg-[#1E2128] cursor-pointer"
          >
            Huỷ
          </button>
          <button
            type="submit"
            disabled={!canProceed}
            className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Tạo thư mục &amp; Lưu ngay
          </button>
        </div>
      </form>
    </div>
  );
}
