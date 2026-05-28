import { useState } from 'react';

interface Props {
  open: boolean;
  title: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  onConfirm: (value: string) => void | Promise<void>;
  onClose: () => void;
}

export function PromptDialog({
  open,
  title,
  placeholder,
  defaultValue,
  confirmText = '确认',
  onConfirm,
  onClose,
}: Props) {
  const [value, setValue] = useState(defaultValue ?? '');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function submit() {
    const v = value.trim();
    if (!v) return;
    setBusy(true);
    try {
      await onConfirm(v);
      setValue('');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="w-[420px] bg-white rounded-xl border border-canvas-200 p-5 space-y-4">
        <div className="text-base font-medium text-canvas-900">{title}</div>
        <input
          autoFocus
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') submit(); }}
          placeholder={placeholder}
          className="w-full px-3 py-2 border border-canvas-300 rounded-lg text-sm focus:outline-none focus:border-canvas-500"
        />
        <div className="flex justify-end gap-2">
          <button
            onClick={() => { setValue(''); onClose(); }}
            className="px-3 py-1.5 text-sm text-canvas-700 hover:bg-canvas-100 rounded"
          >
            取消
          </button>
          <button
            onClick={submit}
            disabled={busy || !value.trim()}
            className="px-4 py-1.5 text-sm bg-canvas-800 text-canvas-50 hover:bg-canvas-900 rounded disabled:bg-canvas-300"
          >
            {busy ? '...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
