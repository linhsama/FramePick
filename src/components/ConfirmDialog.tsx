import { useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, Loader2 } from 'lucide-react';
import { ConfirmActionConfig } from '../types';

interface ConfirmDialogProps {
  config: ConfirmActionConfig | null;
  onCancel: () => void;
}

export function ConfirmDialog({ config, onCancel }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [inputValue, setInputValue] = useState('');

  useEffect(() => {
    setInputValue(config?.inputDefaultValue ?? '');
  }, [config]);

  useEffect(() => {
    if (!config || busy) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [config, busy, onCancel]);

  if (!config) return null;

  const hasInput = Boolean(config.inputLabel);
  const inputValid = !hasInput || inputValue.trim().length > 0;

  const handleConfirm = async () => {
    if (!inputValid) return;
    setBusy(true);
    try {
      await config.onConfirm(hasInput ? inputValue.trim() : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fp-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label={config.title}
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#16181D] border border-[#2C313C] p-6 flex flex-col gap-4 shadow-2xl animate-fp-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          {config.danger ? (
            <ShieldAlert className="w-5 h-5 text-[#FB7185] shrink-0 mt-0.5" />
          ) : (
            <ShieldCheck className="w-5 h-5 text-[#F2B705] shrink-0 mt-0.5" />
          )}
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-base font-semibold text-[#F4F4F6]">{config.title}</h2>
            <p className="text-sm text-[#A1A7B3] leading-relaxed">{config.description}</p>
          </div>
        </div>

        {hasInput && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="confirm-dialog-input" className="text-xs font-medium text-[#A1A7B3]">
              {config.inputLabel}
            </label>
            <input
              id="confirm-dialog-input"
              type="text"
              value={inputValue}
              disabled={busy}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && inputValid && !busy) {
                  e.preventDefault();
                  void handleConfirm();
                }
              }}
              placeholder={config.inputPlaceholder}
              className="h-10 px-3 rounded-md bg-[#0E1013] border border-[#2C313C] text-sm text-[#F4F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F2B705] disabled:opacity-60"
            />
          </div>
        )}

        {config.details.length > 0 && (
          <ul className="bg-[#0F1115] border border-[#22252C] rounded-lg px-4 py-3 flex flex-col gap-1.5 text-xs text-[#D4D7DE]">
            {config.details.map((line, idx) => (
              <li key={idx} className="leading-relaxed">
                {line}
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-md text-xs font-medium text-[#A1A7B3] hover:text-[#F4F4F6] hover:bg-[#1F232B] disabled:opacity-50 cursor-pointer transition-all active:scale-[0.98]"
          >
            Huỷ
          </button>
          <button
            type="button"
            disabled={busy || !inputValid}
            onClick={handleConfirm}
            className={`px-4 py-2 rounded-md text-xs font-semibold disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer transition-all active:scale-[0.98] ${
              config.danger
                ? 'bg-[#E11D48] text-white hover:bg-[#F43F5E]'
                : 'bg-[#F2B705] text-[#0C0D10] hover:bg-[#F5C736]'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {busy ? 'Đang thực hiện...' : config.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
