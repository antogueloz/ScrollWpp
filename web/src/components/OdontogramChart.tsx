import { useState } from 'react';
import { Icon } from './AppIcon';
import type { OdontogramToothEntry } from '../api/client';

interface ToothDef {
  num: number;
  type: string;
  shape: 'molar' | 'premolar' | 'canino' | 'incisivo';
}

const UPPER_RIGHT: ToothDef[] = [
  { num: 18, type: 'Tercer molar (muela del juicio) superior derecho', shape: 'molar' },
  { num: 17, type: 'Segundo molar superior derecho', shape: 'molar' },
  { num: 16, type: 'Primer molar superior derecho', shape: 'molar' },
  { num: 15, type: 'Segundo premolar superior derecho', shape: 'premolar' },
  { num: 14, type: 'Primer premolar superior derecho', shape: 'premolar' },
  { num: 13, type: 'Canino superior derecho', shape: 'canino' },
  { num: 12, type: 'Incisivo lateral superior derecho', shape: 'incisivo' },
  { num: 11, type: 'Incisivo central superior derecho', shape: 'incisivo' },
];

const UPPER_LEFT: ToothDef[] = [
  { num: 21, type: 'Incisivo central superior izquierdo', shape: 'incisivo' },
  { num: 22, type: 'Incisivo lateral superior izquierdo', shape: 'incisivo' },
  { num: 23, type: 'Canino superior izquierdo', shape: 'canino' },
  { num: 24, type: 'Primer premolar superior izquierdo', shape: 'premolar' },
  { num: 25, type: 'Segundo premolar superior izquierdo', shape: 'premolar' },
  { num: 26, type: 'Primer molar superior izquierdo', shape: 'molar' },
  { num: 27, type: 'Segundo molar superior izquierdo', shape: 'molar' },
  { num: 28, type: 'Tercer molar (muela del juicio) superior izquierdo', shape: 'molar' },
];

const LOWER_RIGHT: ToothDef[] = [
  { num: 48, type: 'Tercer molar (muela del juicio) inferior derecho', shape: 'molar' },
  { num: 47, type: 'Segundo molar inferior derecho', shape: 'molar' },
  { num: 46, type: 'Primer molar inferior derecho', shape: 'molar' },
  { num: 45, type: 'Segundo premolar inferior derecho', shape: 'premolar' },
  { num: 44, type: 'Primer premolar inferior derecho', shape: 'premolar' },
  { num: 43, type: 'Canino inferior derecho', shape: 'canino' },
  { num: 42, type: 'Incisivo lateral inferior derecho', shape: 'incisivo' },
  { num: 41, type: 'Incisivo central inferior derecho', shape: 'incisivo' },
];

const LOWER_LEFT: ToothDef[] = [
  { num: 31, type: 'Incisivo central inferior izquierdo', shape: 'incisivo' },
  { num: 32, type: 'Incisivo lateral inferior izquierdo', shape: 'incisivo' },
  { num: 33, type: 'Canino inferior izquierdo', shape: 'canino' },
  { num: 34, type: 'Primer premolar inferior izquierdo', shape: 'premolar' },
  { num: 35, type: 'Segundo premolar inferior izquierdo', shape: 'premolar' },
  { num: 36, type: 'Primer molar inferior izquierdo', shape: 'molar' },
  { num: 37, type: 'Segundo molar inferior izquierdo', shape: 'molar' },
  { num: 38, type: 'Tercer molar (muela del juicio) inferior izquierdo', shape: 'molar' },
];

const ALL_TEETH: ToothDef[] = [...UPPER_RIGHT, ...UPPER_LEFT, ...LOWER_RIGHT, ...LOWER_LEFT];

export const TOOTH_STATUS_OPTIONS = [
  { value: 'Sano', fill: '#f8fafc', stroke: '#94a3b8', badge: 'bg-slate-100 text-slate-700' },
  { value: 'Caries', fill: '#fecaca', stroke: '#dc2626', badge: 'bg-rose-100 text-rose-800' },
  { value: 'Ortodoncia', fill: '#ddd6fe', stroke: '#7c3aed', badge: 'bg-violet-100 text-violet-800' },
  { value: 'Obturado / Curado', fill: '#bfdbfe', stroke: '#2563eb', badge: 'bg-blue-100 text-blue-800' },
  { value: 'Endodoncia', fill: '#fed7aa', stroke: '#ea580c', badge: 'bg-orange-100 text-orange-800' },
  { value: 'Corona / Prótesis', fill: '#fde68a', stroke: '#d97706', badge: 'bg-amber-100 text-amber-800' },
  { value: 'Indicado extracción', fill: '#fca5a5', stroke: '#991b1b', badge: 'bg-red-100 text-red-900' },
  { value: 'Ausente', fill: '#cbd5e1', stroke: '#475569', badge: 'bg-slate-200 text-slate-700' },
  { value: 'Implante', fill: '#a7f3d0', stroke: '#059669', badge: 'bg-emerald-100 text-emerald-800' },
  { value: 'Fractura', fill: '#fbcfe8', stroke: '#db2777', badge: 'bg-pink-100 text-pink-800' },
] as const;

export const TOOTH_EXCEPTIONALITIES = [
  'Ninguna',
  'Diente supernumerario',
  'Diente retenido / impactado',
  'Agenesia congénita',
  'Sensibilidad extrema',
  'Diente temporal persistente',
  'Movilidad dental',
  'Otra excepcionalidad',
] as const;

function styleOfStatus(status?: string) {
  return TOOTH_STATUS_OPTIONS.find((s) => s.value === status) ?? TOOTH_STATUS_OPTIONS[0];
}

function ToothSvg({
  def,
  upper,
  entry,
  selected,
  onClick,
}: {
  def: ToothDef;
  upper: boolean;
  entry?: OdontogramToothEntry;
  selected: boolean;
  onClick: () => void;
}) {
  const st = styleOfStatus(entry?.status);
  const hasMarker = Boolean(entry && (entry.status !== 'Sano' || entry.exceptionality || entry.note));

  const crownPath =
    def.shape === 'molar'
      ? upper
        ? 'M5 24 C4 14, 7 8, 12 8 C15 8, 17 10, 20 8 C25 8, 28 14, 27 24 C25 29, 7 29, 5 24 Z'
        : 'M5 10 C7 5, 25 5, 27 10 C28 20, 25 26, 20 26 C17 24, 15 24, 12 26 C7 26, 4 20, 5 10 Z'
      : def.shape === 'premolar'
        ? upper
          ? 'M7 24 C7 13, 10 8, 16 8 C22 8, 25 13, 25 24 C23 29, 9 29, 7 24 Z'
          : 'M7 10 C9 5, 23 5, 25 10 C25 21, 22 26, 16 26 C10 26, 7 21, 7 10 Z'
        : def.shape === 'canino'
          ? upper
            ? 'M8 23 C8 14, 12 6, 16 5 C20 6, 24 14, 24 23 C22 29, 10 29, 8 23 Z'
            : 'M8 11 C10 5, 22 5, 24 11 C24 20, 20 28, 16 29 C12 28, 8 20, 8 11 Z'
          : upper
            ? 'M8 24 C8 13, 10 8, 16 8 C22 8, 24 13, 24 24 C22 28, 10 28, 8 24 Z'
            : 'M8 10 C10 6, 22 6, 24 10 C24 21, 22 26, 16 26 C10 26, 8 21, 8 10 Z';

  const rootsPath =
    def.shape === 'molar'
      ? upper
        ? 'M9 10 L7 2 L12 8 M23 10 L25 2 L20 8'
        : 'M9 24 L7 32 L12 26 M23 24 L25 32 L20 26'
      : upper
        ? 'M12 9 L16 2 L20 9'
        : 'M12 25 L16 32 L20 25';

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${def.num} — ${def.type}${entry ? ` (${entry.status})` : ''}`}
      className={`group relative flex flex-col items-center rounded-md p-0.5 transition ${
        selected
          ? 'bg-blue-100 ring-2 ring-blue-500'
          : hasMarker
            ? 'bg-slate-100 hover:bg-blue-50'
            : 'hover:bg-slate-100'
      }`}
    >
      {upper && <span className="text-[10px] font-semibold text-slate-600 tabular-nums">{def.num}</span>}
      <svg viewBox="0 0 32 34" className="h-8 w-7">
        <path d={rootsPath} fill="none" stroke={st.stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d={crownPath} fill={st.fill} stroke={st.stroke} strokeWidth="1.8" />
        {entry?.status === 'Ausente' && (
          <path d="M7 7 L25 27 M25 7 L7 27" stroke="#475569" strokeWidth="2" strokeLinecap="round" />
        )}
        {entry?.status === 'Ortodoncia' && (
          <g>
            <line x1="4" y1="17" x2="28" y2="17" stroke="#6d28d9" strokeWidth="1.4" />
            <rect x="13" y="14" width="6" height="6" rx="1" fill="#7c3aed" />
          </g>
        )}
        {entry?.status === 'Caries' && <circle cx="16" cy="17" r="3.5" fill="#dc2626" />}
      </svg>
      {!upper && <span className="text-[10px] font-semibold text-slate-600 tabular-nums">{def.num}</span>}
      {(entry?.exceptionality || entry?.note) && (
        <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 ring-1 ring-white" />
      )}
    </button>
  );
}

interface OdontogramChartProps {
  value: OdontogramToothEntry[];
  onChange?: (next: OdontogramToothEntry[]) => void;
  readOnly?: boolean;
}

export function OdontogramChart({ value, onChange, readOnly = false }: OdontogramChartProps) {
  const [selectedNum, setSelectedNum] = useState<number | null>(null);
  const selectedDef = ALL_TEETH.find((t) => t.num === selectedNum) ?? null;
  const currentEntry = selectedNum ? value.find((t) => t.tooth === selectedNum) : undefined;

  const [draftStatus, setDraftStatus] = useState('Caries');
  const [draftExcep, setDraftExcep] = useState('Ninguna');
  const [draftNote, setDraftNote] = useState('');

  function openTooth(def: ToothDef) {
    setSelectedNum(def.num);
    const existing = value.find((t) => t.tooth === def.num);
    setDraftStatus(existing?.status || 'Caries');
    setDraftExcep(existing?.exceptionality || 'Ninguna');
    setDraftNote(existing?.note || '');
  }

  function applyTooth() {
    if (!selectedDef || !onChange) return;
    const cleanExcep = draftExcep && draftExcep !== 'Ninguna' ? draftExcep : undefined;
    const cleanNote = draftNote.trim() || undefined;
    const others = value.filter((t) => t.tooth !== selectedDef.num);
    if (draftStatus === 'Sano' && !cleanExcep && !cleanNote) {
      onChange(others);
    } else {
      onChange([
        ...others,
        {
          tooth: selectedDef.num,
          toothType: selectedDef.type,
          status: draftStatus,
          ...(cleanExcep ? { exceptionality: cleanExcep } : {}),
          ...(cleanNote ? { note: cleanNote } : {}),
        },
      ]);
    }
    setSelectedNum(null);
  }

  function clearTooth(num: number) {
    if (!onChange) return;
    onChange(value.filter((t) => t.tooth !== num));
    if (selectedNum === num) setSelectedNum(null);
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h5 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Icon icon="lucide:smile" className="h-4 w-4 text-blue-600" />
            Odontograma Interactivo (Arcada Superior e Inferior · FDI)
          </h5>
          {!readOnly && (
            <p className="text-[11px] text-slate-500">
              Haz clic en cualquier diente para registrar caries, ortodoncia, estado, excepcionalidad o acotación.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 text-[10px]">
          {TOOTH_STATUS_OPTIONS.slice(1, 6).map((st) => (
            <span key={st.value} className={`rounded-full px-2 py-0.5 font-medium ${st.badge}`}>
              {st.value}
            </span>
          ))}
        </div>
      </div>

      {/* Arcadas superior e inferior */}
      <div className="overflow-x-auto rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 space-y-2">
        <div className="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Arcada Superior (Derecha 18–11 | Izquierda 21–28)
        </div>
        <div className="flex items-center justify-center gap-0.5 min-w-[540px]">
          <div className="flex gap-0.5">
            {UPPER_RIGHT.map((def) => (
              <ToothSvg
                key={def.num}
                def={def}
                upper
                entry={value.find((t) => t.tooth === def.num)}
                selected={selectedNum === def.num}
                onClick={() => openTooth(def)}
              />
            ))}
          </div>
          <div className="mx-1.5 h-10 w-px bg-slate-300" />
          <div className="flex gap-0.5">
            {UPPER_LEFT.map((def) => (
              <ToothSvg
                key={def.num}
                def={def}
                upper
                entry={value.find((t) => t.tooth === def.num)}
                selected={selectedNum === def.num}
                onClick={() => openTooth(def)}
              />
            ))}
          </div>
        </div>

        <div className="border-t border-dashed border-slate-300" />

        <div className="flex items-center justify-center gap-0.5 min-w-[540px]">
          <div className="flex gap-0.5">
            {LOWER_RIGHT.map((def) => (
              <ToothSvg
                key={def.num}
                def={def}
                upper={false}
                entry={value.find((t) => t.tooth === def.num)}
                selected={selectedNum === def.num}
                onClick={() => openTooth(def)}
              />
            ))}
          </div>
          <div className="mx-1.5 h-10 w-px bg-slate-300" />
          <div className="flex gap-0.5">
            {LOWER_LEFT.map((def) => (
              <ToothSvg
                key={def.num}
                def={def}
                upper={false}
                entry={value.find((t) => t.tooth === def.num)}
                selected={selectedNum === def.num}
                onClick={() => openTooth(def)}
              />
            ))}
          </div>
        </div>
        <div className="text-center text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Arcada Inferior (Derecha 48–41 | Izquierda 31–38)
        </div>
      </div>

      {/* Editor de pieza seleccionada */}
      {selectedDef && !readOnly && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-blue-950">
              Pieza #{selectedDef.num} — {selectedDef.type}
            </div>
            <button
              type="button"
              onClick={() => setSelectedNum(null)}
              className="text-xs text-slate-500 hover:text-slate-700"
            >
              Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Estado / Diagnóstico</label>
              <select
                value={draftStatus}
                onChange={(e) => setDraftStatus(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                {TOOTH_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Excepcionalidad</label>
              <select
                value={draftExcep}
                onChange={(e) => setDraftExcep(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                {TOOTH_EXCEPTIONALITIES.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Acotación / Nota del odontólogo</label>
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Ej. Caries oclusal profunda, requiere brackets en arcada superior..."
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            {currentEntry && (
              <button
                type="button"
                onClick={() => clearTooth(selectedDef.num)}
                className="rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
              >
                Limpiar pieza
              </button>
            )}
            <button
              type="button"
              onClick={applyTooth}
              className="rounded bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
            >
              Guardar en pieza #{selectedDef.num}
            </button>
          </div>
        </div>
      )}

      {/* Resumen de hallazgos dentales */}
      {value.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-700">Piezas registradas ({value.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {value
              .slice()
              .sort((a, b) => a.tooth - b.tooth)
              .map((entry) => {
                const st = styleOfStatus(entry.status);
                return (
                  <div
                    key={entry.tooth}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-bold text-slate-800">#{entry.tooth}</span>
                    <span className="text-slate-500">({entry.toothType})</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.badge}`}>{entry.status}</span>
                    {entry.exceptionality && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        {entry.exceptionality}
                      </span>
                    )}
                    {entry.note && <span className="text-slate-600">· {entry.note}</span>}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => clearTooth(entry.tooth)}
                        className="ml-1 text-slate-400 hover:text-rose-600"
                        title="Quitar pieza"
                      >
                        <Icon icon="lucide:x" className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}
