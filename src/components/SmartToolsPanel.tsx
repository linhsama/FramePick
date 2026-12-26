import {
  SlidersHorizontal,
  Clock,
  Sparkles,
  FileSpreadsheet,
  CheckCheck,
  ShieldCheck,
  Eye,
  EyeOff,
} from 'lucide-react';
import { SensitivityPreset } from '../types';

interface SmartToolsPanelProps {
  open: boolean;
  hasFeatures: boolean;
  isBusy: boolean;
  sensitivity: SensitivityPreset;
  burstWindowSec: number;
  dimFlagged: boolean;
  unverifiedGroupsCount: number;
  untaggedKeepCount: number;
  totalPhotos: number;
  onChangeSensitivity: (preset: SensitivityPreset, burstSec: number) => void;
  onToggleDimFlagged: () => void;
  onAutoSessionLabels: (gapMinutes: number) => void;
  onAutoPickAllGroups: () => void;
  onVerifyRemainingGroups: () => void;
  onAiTagKeptPhotos: () => void;
  onExportCsv: () => void;
}

const SENSITIVITY_OPTIONS: Array<{
  id: SensitivityPreset;
  label: string;
  desc: string;
}> = [
  { id: 'strict', label: 'Chặt', desc: 'Chỉ gom ảnh gần như giống hệt' },
  { id: 'balanced', label: 'Cân bằng', desc: 'Mặc định cho ảnh sự kiện' },
  { id: 'relaxed', label: 'Mở rộng', desc: 'Gom cả ảnh hơi đổi dáng/góc' },
];

const BURST_OPTIONS = [15, 45, 120];

export function SmartToolsPanel({
  open,
  hasFeatures,
  isBusy,
  sensitivity,
  burstWindowSec,
  dimFlagged,
  unverifiedGroupsCount,
  untaggedKeepCount,
  totalPhotos,
  onChangeSensitivity,
  onToggleDimFlagged,
  onAutoSessionLabels,
  onAutoPickAllGroups,
  onVerifyRemainingGroups,
  onAiTagKeptPhotos,
  onExportCsv,
}: SmartToolsPanelProps) {
  if (!open) return null;

  return (
    <div className="rounded-lg bg-[#12151C] border border-[#262B37] p-4 flex flex-col gap-4 text-xs animate-fp-fade">
      {/* Row 1: Instant re-clustering sensitivity + burst window + display options */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#9CA3AF] inline-flex items-center gap-1.5 font-medium">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#F2B705]" />
              Độ nhạy gom trùng:
            </span>
            <div className="inline-flex items-center p-0.5 rounded-md bg-[#0B0D11] border border-[#242834]">
              {SENSITIVITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!hasFeatures || isBusy}
                  title={opt.desc}
                  onClick={() => onChangeSensitivity(opt.id, burstWindowSec)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap ${
                    sensitivity === opt.id
                      ? 'bg-[#F2B705] text-[#0C0D10] font-semibold'
                      : 'text-[#A1A7B3] hover:text-[#F4F4F6]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#9CA3AF] inline-flex items-center gap-1.5 font-medium">
              <Clock className="w-3.5 h-3.5 text-[#9CA3AF]" />
              Nhịp chụp:
            </span>
            <div className="inline-flex items-center p-0.5 rounded-md bg-[#0B0D11] border border-[#242834]">
              {BURST_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={!hasFeatures || isBusy}
                  onClick={() => onChangeSensitivity(sensitivity, sec)}
                  className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap ${
                    burstWindowSec === sec
                      ? 'bg-[#262C3A] text-[#F4F4F6] font-semibold'
                      : 'text-[#9CA3AF] hover:text-[#F4F4F6]'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleDimFlagged}
          className={`h-8 px-3 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
            dimFlagged
              ? 'bg-[#191D26] border-[#343B4B] text-[#E5E7EB]'
              : 'bg-[#0E1015] border-[#242834] text-[#9CA3AF] hover:text-[#F4F4F6]'
          }`}
        >
          {dimFlagged ? <Eye className="w-3.5 h-3.5 text-[#34D399]" /> : <EyeOff className="w-3.5 h-3.5" />}
          {dimFlagged ? 'Đang làm mờ ảnh trùng/mờ' : 'Hiện rõ mọi ảnh'}
        </button>
      </div>

      {/* Row 2: 1-Click smart workflow actions */}
      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#1F242E]">
        <button
          type="button"
          disabled={!hasFeatures || isBusy}
          onClick={onAutoPickAllGroups}
          className="h-8 px-3 rounded-md bg-[#10B981]/15 border border-[#10B981]/40 text-[#34D399] hover:bg-[#10B981]/25 disabled:opacity-40 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
        >
          <CheckCheck className="w-3.5 h-3.5" />
          Chốt #1 tất cả nhóm
        </button>

        {unverifiedGroupsCount > 0 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onVerifyRemainingGroups}
            className="h-8 px-3 rounded-md bg-[#F2B705]/15 border border-[#F2B705]/45 text-[#F2B705] hover:bg-[#F2B705]/25 disabled:opacity-40 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            AI đối chiếu {unverifiedGroupsCount} nhóm còn lại
          </button>
        )}

        <button
          type="button"
          disabled={totalPhotos === 0 || isBusy}
          onClick={onAiTagKeptPhotos}
          className="h-8 px-3 rounded-md bg-[#191D26] border border-[#2D3342] text-[#E5E7EB] hover:border-[#F2B705] hover:text-[#F2B705] disabled:opacity-40 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#F2B705]" />
          AI gắn thẻ ảnh giữ ({untaggedKeepCount > 0 ? untaggedKeepCount : totalPhotos})
        </button>

        <button
          type="button"
          disabled={totalPhotos === 0 || isBusy}
          onClick={() => onAutoSessionLabels(20)}
          title="Tự động gán nhãn thư mục theo khoảng nghỉ chụp >= 20 phút (vd: Buoi_01_08h30)"
          className="h-8 px-3 rounded-md bg-[#191D26] border border-[#2D3342] text-[#D4D7DE] hover:border-[#60A5FA] hover:text-[#93C5FD] disabled:opacity-40 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
        >
          <Clock className="w-3.5 h-3.5 text-[#60A5FA]" />
          Tự chia nhãn theo buổi chụp
        </button>

        <button
          type="button"
          disabled={totalPhotos === 0 || isBusy}
          onClick={onExportCsv}
          className="h-8 px-3 rounded-md bg-[#191D26] border border-[#2D3342] text-[#D4D7DE] hover:border-[#9CA3AF] hover:text-[#F4F4F6] disabled:opacity-40 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ml-auto"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-[#34D399]" />
          Xuất báo cáo CSV
        </button>
      </div>
    </div>
  );
}
