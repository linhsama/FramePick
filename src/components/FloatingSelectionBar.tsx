import { Check, Copy, AlertTriangle, Folder, X, Download, Sparkles, CheckSquare } from 'lucide-react';
import { MarkStatus } from '../types';

interface FloatingSelectionBarProps {
  selectedCount: number;
  visibleCount: number;
  existingLabels: string[];
  labelDraft: string;
  isBusy: boolean;
  onChangeLabelDraft: (val: string) => void;
  onAssignLabel: (e?: React.FormEvent) => void;
  onMarkSelected: (mark: MarkStatus) => void;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onDownloadSelected: () => void;
  onAiTagSelected: () => void;
}

export function FloatingSelectionBar({
  selectedCount,
  visibleCount,
  existingLabels,
  labelDraft,
  isBusy,
  onChangeLabelDraft,
  onAssignLabel,
  onMarkSelected,
  onSelectAllVisible,
  onClearSelection,
  onDownloadSelected,
  onAiTagSelected,
}: FloatingSelectionBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div
      role="region"
      aria-label="Thao tác hàng loạt với ảnh đã chọn"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-5xl rounded-xl bg-[#11151E]/95 backdrop-blur-md border border-[#3B82F6]/60 shadow-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs animate-fp-modal"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-[#93C5FD] font-mono tabular-nums whitespace-nowrap">
          Đã chọn {selectedCount.toLocaleString('vi-VN')} ảnh
        </span>
        {visibleCount > selectedCount && (
          <button
            type="button"
            onClick={onSelectAllVisible}
            className="px-2 py-1 rounded bg-[#1B2230] text-[#CBD5E1] hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            Chọn hết ({visibleCount.toLocaleString('vi-VN')})
          </button>
        )}
        <button
          type="button"
          onClick={onClearSelection}
          className="px-2 py-1 rounded text-[#9CA3AF] hover:text-[#F4F4F6] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <X className="w-3.5 h-3.5" />
          Bỏ chọn
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={onAssignLabel} className="flex items-center gap-1.5">
          <div className="relative">
            <Folder className="w-3.5 h-3.5 text-[#60A5FA] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              list="framepick-label-suggestions"
              value={labelDraft}
              onChange={(e) => onChangeLabelDraft(e.target.value)}
              placeholder="Gán nhãn thư mục..."
              className="h-8 w-40 sm:w-44 pl-8 pr-2.5 rounded bg-[#0B0E14] border border-[#2C3342] text-xs text-[#F4F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F2B705]"
            />
            {existingLabels.length > 0 && (
              <datalist id="framepick-label-suggestions">
                {existingLabels.map((lb) => (
                  <option key={lb} value={lb} />
                ))}
              </datalist>
            )}
          </div>
          <button
            type="submit"
            disabled={!labelDraft.trim()}
            className="h-8 px-2.5 rounded bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-45 text-white font-medium cursor-pointer whitespace-nowrap"
          >
            Gán
          </button>
        </form>

        <div className="flex items-center gap-1 border-l border-[#262D3B] pl-2">
          <button
            type="button"
            onClick={() => onMarkSelected('keep')}
            className="h-8 px-2.5 rounded bg-[#10B981]/15 text-[#34D399] hover:bg-[#10B981]/25 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            Giữ
          </button>
          <button
            type="button"
            onClick={() => onMarkSelected('duplicate')}
            className="h-8 px-2.5 rounded bg-[#F2B705]/15 text-[#F2B705] hover:bg-[#F2B705]/25 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            Trùng
          </button>
          <button
            type="button"
            onClick={() => onMarkSelected('blurry')}
            className="h-8 px-2.5 rounded bg-[#F43F5E]/15 text-[#FB7185] hover:bg-[#F43F5E]/25 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Mờ
          </button>
        </div>

        <div className="flex items-center gap-1.5 border-l border-[#262D3B] pl-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onAiTagSelected}
            title="Dùng Gemini Vision gắn thẻ và chấm nét cho các ảnh đang chọn"
            className="h-8 px-2.5 rounded bg-[#1B1F2A] border border-[#313847] text-[#E5E7EB] hover:border-[#F2B705] hover:text-[#F2B705] disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#F2B705]" />
            AI gắn thẻ
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onDownloadSelected}
            className="h-8 px-3 rounded bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736] disabled:opacity-45 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Tải ZIP
          </button>
        </div>
      </div>
    </div>
  );
}
