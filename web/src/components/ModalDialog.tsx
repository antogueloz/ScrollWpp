import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from '@iconify/react';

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
    <dialog ref={ref} aria-labelledby={titleId} className={`${maxWidthClass} rounded-xl shadow-2xl`}>
      {open && (
        <div className="rounded-xl border border-slate-200 bg-white text-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h1 id={titleId} className="text-base font-semibold text-slate-900">
              {title}
            </h1>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ventana"
              className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
            >
              <Icon icon="lucide:x" className="h-4 w-4" />
            </button>
          </div>
          <div className="max-h-[78vh] overflow-y-auto p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
