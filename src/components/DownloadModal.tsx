import { useEffect, useState } from 'react';
import { X, Download, ShieldCheck } from 'lucide-react';

export interface DownloadRequest {
  folderName: string;
  quality: 'original' | 'light';
  groupByLabel: boolean;
}

interface DownloadModalProps {
  open: boolean;
  title: string;
  defaultFolderName: string;
  count: number;
  estimatedOriginalMb: number;
  isLocal?: boolean;
  onClose: () => void;
  onConfirm: (req: DownloadRequest) => void;
}

export function DownloadModal({
  open,
  title,
  defaultFolderName,
  count,
  estimatedOriginalMb,
  isLocal = false,
  onClose,
  onConfirm,
}: DownloadModalProps) {
  const [folderName, setFolderName] = useState(defaultFolderName);
  const [quality, setQuality] = useState<'original' | 'light'>(count > 200 ? 'light' : 'original');
  const [groupByLabel, setGroupByLabel] = useState(true);

  useEffect(() => {
    if (open) {
      setFolderName(defaultFolderName);
    }
  }, [open, defaultFolderName]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedFolderName = folderName.trim();
  const canSubmit = trimmedFolderName.length > 0;

  const chunkSize = quality === 'original' ? 35 : 80;
  const parts = Math.max(1, Math.ceil(count / chunkSize));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#14161A] border border-[#262930] overflow-hidden flex flex-col shadow-2xl animate-fp-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#22252C] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Download className="w-4 h-4 text-[#F2B705]" />
            <h2 className="font-display text-base font-semibold text-[#F4F4F6]">{title}</h2>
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

        <div className="px-6 py-5 flex flex-col gap-4 text-sm">
          <p className="text-xs text-[#A1A7B3] leading-relaxed">
            Sẽ đóng gói <strong className="text-[#F4F4F6]">{count.toLocaleString('vi-VN')}</strong>{' '}
            ảnh thành <strong className="text-[#F4F4F6]">{parts} file ZIP</strong>
            {estimatedOriginalMb > 0 && quality === 'original'
              ? ` (ước tính gốc ~${
                  estimatedOriginalMb > 1024
                    ? `${(estimatedOriginalMb / 1024).toFixed(1)} GB`
                    : `${Math.round(estimatedOriginalMb)} MB`
                })`
              : ''}
            . Chia nhỏ tự động để trình duyệt không bị tràn bộ nhớ.
          </p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="download-folder-name" className="text-xs font-medium text-[#A1A7B3]">
              Tên thư mục lọc / file ZIP
            </label>
            <input
              id="download-folder-name"
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              className="h-10 px-3 rounded-md bg-[#0E1013] border border-[#2C313C] text-sm text-[#F4F4F6] focus:outline-none focus:border-[#F2B705]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => setQuality('original')}
              className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                quality === 'original'
                  ? 'border-[#F2B705] bg-[#F2B705]/10'
                  : 'border-[#262930] bg-[#101216] hover:border-[#3A3F4B]'
              }`}
            >
              <div className="text-xs font-semibold text-[#F4F4F6]">
                Ảnh gốc đầy đủ (Chất lượng máy ảnh)
              </div>
              <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                {isLocal
                  ? 'Giữ nguyên file gốc từ thư mục máy tính, mỗi gói 35 ảnh.'
                  : 'Tải nguyên file gốc từ Google Drive, mỗi gói 35 ảnh.'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setQuality('light')}
              className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                quality === 'light'
                  ? 'border-[#F2B705] bg-[#F2B705]/10'
                  : 'border-[#262930] bg-[#101216] hover:border-[#3A3F4B]'
              }`}
            >
              <div className="text-xs font-semibold text-[#F4F4F6]">
                Ảnh nhẹ 1200px (Nhanh cho bộ lớn)
              </div>
              <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                Tải rất nhanh, nhẹ dung lượng ổ đĩa, mỗi gói 80 ảnh.
              </p>
            </button>
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={groupByLabel}
              onChange={(e) => setGroupByLabel(e.target.checked)}
              className="mt-0.5 accent-[#F2B705]"
            />
            <span className="text-xs text-[#D4D7DE]">
              Tự chia sẵn thư mục con bên trong file ZIP theo nhãn / trạng thái đã gán
            </span>
          </label>

          <div className="flex items-center gap-2 text-[11px] text-[#8E95A2]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
            <span>
              {isLocal
                ? 'Chỉ đọc để đóng gói — không xoá hay sửa ảnh gốc trên máy tính.'
                : 'Chỉ đọc để tải về máy — không xoá hay sửa gì trên link gốc.'}
            </span>
          </div>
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
            type="button"
            disabled={!canSubmit}
            onClick={() => onConfirm({ folderName: trimmedFolderName, quality, groupByLabel })}
            className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Bắt đầu tải về
          </button>
        </div>
      </div>
    </div>
  );
}
