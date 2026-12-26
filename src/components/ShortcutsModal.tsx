import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string; label: string }>;
}> = [
  {
    title: 'Trên lưới ảnh & danh sách nhóm',
    items: [
      { keys: '← → ↑ ↓', label: 'Di chuyển giữa các ảnh' },
      { keys: 'Enter', label: 'Mở khung soi / so sánh 2 ảnh' },
      { keys: 'Space / X', label: 'Chọn hoặc bỏ chọn ảnh đang trỏ' },
      { keys: 'Shift + Click', label: 'Chọn nhanh cả khoảng nhiều ảnh liên tiếp' },
      { keys: 'P / D / B', label: 'Đánh dấu Giữ / Trùng / Mờ' },
      { keys: 'G', label: 'Chỉ giữ duy nhất tấm đang trỏ trong nhóm' },
      { keys: 'Ctrl + Z', label: 'Hoàn tác thao tác đánh dấu gần nhất' },
      { keys: 'Esc', label: 'Bỏ chọn tất cả hoặc đóng cửa sổ' },
    ],
  },
  {
    title: 'Trong khung so sánh (Lightbox)',
    items: [
      { keys: 'Giữ Space', label: 'Chế độ chồng ảnh — nháy nhanh sang ảnh chuẩn' },
      { keys: 'Z', label: 'Đổi mức phóng 100% → 200% → 300% (kéo chuột soi đồng bộ)' },
      { keys: 'G', label: 'Chỉ giữ tấm này (tự nhảy sang nhóm tiếp nếu bật Tự chuyển)' },
      { keys: 'A', label: 'Không trùng — giữ tất cả ảnh trong nhóm này' },
      { keys: 'N', label: 'Chuyển nhanh sang nhóm trùng tiếp theo' },
      { keys: '?', label: 'Mở / đóng bảng phím tắt này' },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Phím tắt lọc ảnh nhanh"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-[#14161A] border border-[#262930] overflow-hidden shadow-2xl animate-fp-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#22252C] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Keyboard className="w-4 h-4 text-[#F2B705]" />
            <h2 className="font-display text-base font-semibold text-[#F4F4F6]">
              Phím tắt lọc ảnh ít thao tác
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

        <div className="px-6 py-5 flex flex-col gap-5 max-h-[75vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-2.5">
              <h3 className="text-xs font-semibold text-[#F2B705]">{group.title}</h3>
              <dl className="divide-y divide-[#1E222A] border-t border-b border-[#1E222A]">
                {group.items.map((item) => (
                  <div
                    key={item.keys + item.label}
                    className="py-2 flex items-center justify-between gap-4 text-xs"
                  >
                    <dt className="text-[#C7CBD4]">{item.label}</dt>
                    <dd className="font-mono text-[11px] text-[#F4F4F6] bg-[#1C2029] border border-[#2C3240] rounded px-2 py-0.5 shrink-0">
                      {item.keys}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
