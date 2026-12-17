import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './AppIcon';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  maxWidthClass?: string;
}

export function ModalDialog({ open, onClose, title, children, maxWidthClass = 'max-w-2xl' }: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`${maxWidthClass} rounded-2xl shadow-2xl`}
    >
      {open && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 px-4 py-3 sm:px-5 sm:py-4">
            <h1 id={titleId} className="min-w-0 text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
              {title}
            </h1>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ventana"
              className="inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 min-h-[36px] min-w-[36px] text-slate-500 dark:text-slate-400 transition hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-white"
            >
              <Icon icon="lucide:x" className="h-4 w-4" />
            </button>
          </div>
          <div className="max-h-[82dvh] overflow-y-auto p-4 sm:p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
