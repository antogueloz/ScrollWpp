import { useState, type ChangeEvent } from 'react';
import { Icon } from './AppIcon';
import type { BodyMapZoneEntry } from '../api/client';

interface BodyZoneDef {
  id: string;
  label: string;
  view: 'anterior' | 'posterior';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

const ANTERIOR_ZONES: BodyZoneDef[] = [
  { id: 'cabeza', label: 'Cabeza / Rostro', view: 'anterior', cx: 60, cy: 22, rx: 12, ry: 14 },
  { id: 'cuello', label: 'Cuello / Garganta', view: 'anterior', cx: 60, cy: 40, rx: 7, ry: 5 },
  { id: 'torax', label: 'Pecho / Tórax', view: 'anterior', cx: 60, cy: 60, rx: 16, ry: 14 },
  { id: 'abdomen', label: 'Abdomen', view: 'anterior', cx: 60, cy: 84, rx: 14, ry: 12 },
  { id: 'pelvis', label: 'Cadera / Pelvis', view: 'anterior', cx: 60, cy: 102, rx: 15, ry: 8 },
  { id: 'hombro_der', label: 'Hombro derecho', view: 'anterior', cx: 36, cy: 50, rx: 7, ry: 7 },
  { id: 'hombro_izq', label: 'Hombro izquierdo', view: 'anterior', cx: 84, cy: 50, rx: 7, ry: 7 },
  { id: 'brazo_der', label: 'Brazo derecho', view: 'anterior', cx: 28, cy: 74, rx: 6, ry: 16 },
  { id: 'brazo_izq', label: 'Brazo izquierdo', view: 'anterior', cx: 92, cy: 74, rx: 6, ry: 16 },
  { id: 'mano_der', label: 'Mano derecha', view: 'anterior', cx: 22, cy: 99, rx: 5, ry: 7 },
  { id: 'mano_izq', label: 'Mano izquierda', view: 'anterior', cx: 98, cy: 99, rx: 5, ry: 7 },
  { id: 'pierna_der', label: 'Pierna / Muslo derecho', view: 'anterior', cx: 49, cy: 132, rx: 8, ry: 20 },
  { id: 'pierna_izq', label: 'Pierna / Muslo izquierdo', view: 'anterior', cx: 71, cy: 132, rx: 8, ry: 20 },
  { id: 'rodilla_der', label: 'Rodilla derecha', view: 'anterior', cx: 49, cy: 156, rx: 7, ry: 6 },
  { id: 'rodilla_izq', label: 'Rodilla izquierda', view: 'anterior', cx: 71, cy: 156, rx: 7, ry: 6 },
  { id: 'pie_der', label: 'Tobillo / Pie derecho', view: 'anterior', cx: 49, cy: 184, rx: 7, ry: 12 },
  { id: 'pie_izq', label: 'Tobillo / Pie izquierdo', view: 'anterior', cx: 71, cy: 184, rx: 7, ry: 12 },
];

const POSTERIOR_ZONES: BodyZoneDef[] = [
  { id: 'nuca', label: 'Nuca / Occipital', view: 'posterior', cx: 60, cy: 26, rx: 12, ry: 13 },
  { id: 'espalda_alta', label: 'Espalda alta', view: 'posterior', cx: 60, cy: 60, rx: 16, ry: 14 },
  { id: 'lumbar', label: 'Zona lumbar', view: 'posterior', cx: 60, cy: 84, rx: 14, ry: 11 },
  { id: 'gluteos', label: 'Glúteos', view: 'posterior', cx: 60, cy: 103, rx: 15, ry: 9 },
  { id: 'brazo_post_der', label: 'Brazo post. izquierdo', view: 'posterior', cx: 28, cy: 74, rx: 6, ry: 16 },
  { id: 'brazo_post_izq', label: 'Brazo post. derecho', view: 'posterior', cx: 92, cy: 74, rx: 6, ry: 16 },
  { id: 'pierna_post_der', label: 'Pierna post. izquierda', view: 'posterior', cx: 49, cy: 138, rx: 8, ry: 24 },
  { id: 'pierna_post_izq', label: 'Pierna post. derecha', view: 'posterior', cx: 71, cy: 138, rx: 8, ry: 24 },
  { id: 'talon_der', label: 'Talón / Pantorrilla izq.', view: 'posterior', cx: 49, cy: 178, rx: 7, ry: 14 },
  { id: 'talon_izq', label: 'Talón / Pantorrilla der.', view: 'posterior', cx: 71, cy: 178, rx: 7, ry: 14 },
];

const ALL_ZONES = [...ANTERIOR_ZONES, ...POSTERIOR_ZONES];

export const BODY_FINDINGS = [
  'Dolencia / Dolor',
  'Sarpullido / Erupción',
  'Inflamación',
  'Herida / Corte',
  'Hematoma / Golpe',
  'Lesión / Lunar',
  'Otra observación',
] as const;

const SEVERITY_STYLE: Record<'leve' | 'moderada' | 'severa', { fill: string; stroke: string; badge: string }> = {
  leve: { fill: 'rgba(251, 191, 36, 0.45)', stroke: '#d97706', badge: 'bg-amber-100 text-amber-800' },
  moderada: { fill: 'rgba(249, 115, 22, 0.5)', stroke: '#ea580c', badge: 'bg-orange-100 text-orange-800' },
  severa: { fill: 'rgba(239, 68, 68, 0.55)', stroke: '#dc2626', badge: 'bg-rose-100 text-rose-800' },
};

function NeutralSilhouetteSvg({
  zones,
  title,
  value,
  selectedZoneId,
  onSelect,
}: {
  zones: BodyZoneDef[];
  title: string;
  value: BodyMapZoneEntry[];
  selectedZoneId: string | null;
  onSelect: (z: BodyZoneDef) => void;
}) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-slate-100 bg-slate-50/70 p-2.5">
      <span className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{title}</span>
      <svg viewBox="0 0 120 205" className="h-56 w-36 select-none">
        {/* Silueta neutra sin género */}
        <circle cx="60" cy="21" r="12" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.5" />
        <rect x="54" y="33" width="12" height="9" rx="3" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.2" />
        <path
          d="M36 44 C42 41, 78 41, 84 44 L98 92 L91 96 L81 60 L78 106 L80 192 L67 192 L63 116 L57 116 L53 192 L40 192 L42 106 L39 60 L29 96 L22 92 Z"
          fill="#e2e8f0"
          stroke="#94a3b8"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        {zones.map((z) => {
          const entry = value.find((e) => e.zoneId === z.id);
          const isSelected = selectedZoneId === z.id;
          const sevStyle = entry ? SEVERITY_STYLE[entry.severity ?? 'moderada'] : null;
          return (
            <ellipse
              key={z.id}
              cx={z.cx}
              cy={z.cy}
              rx={z.rx}
              ry={z.ry}
              onClick={() => onSelect(z)}
              className="cursor-pointer transition-all"
              fill={sevStyle ? sevStyle.fill : isSelected ? 'rgba(59, 130, 246, 0.35)' : 'rgba(59, 130, 246, 0.08)'}
              stroke={sevStyle ? sevStyle.stroke : isSelected ? '#2563eb' : 'transparent'}
              strokeWidth={sevStyle || isSelected ? '1.8' : '1'}
            >
              <title>{entry ? `${z.label}: ${entry.finding}` : z.label}</title>
            </ellipse>
          );
        })}
      </svg>
    </div>
  );
}

interface BodyMapChartProps {
  value: BodyMapZoneEntry[];
  onChange?: (next: BodyMapZoneEntry[]) => void;
  onAttachZoneImage?: (zone: BodyMapZoneEntry, file: File) => void;
  zoneImagePreviews?: Record<string, string>;
  readOnly?: boolean;
}

export function BodyMapChart({
  value,
  onChange,
  onAttachZoneImage,
  zoneImagePreviews = {},
  readOnly = false,
}: BodyMapChartProps) {
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const selectedDef = ALL_ZONES.find((z) => z.id === selectedZoneId) ?? null;
  const currentEntry = selectedZoneId ? value.find((e) => e.zoneId === selectedZoneId) : undefined;

  const [draftFinding, setDraftFinding] = useState<string>(BODY_FINDINGS[0]);
  const [draftSeverity, setDraftSeverity] = useState<'leve' | 'moderada' | 'severa'>('moderada');
  const [draftNote, setDraftNote] = useState('');

  function openZone(z: BodyZoneDef) {
    setSelectedZoneId(z.id);
    const existing = value.find((e) => e.zoneId === z.id);
    setDraftFinding(existing?.finding || BODY_FINDINGS[0]);
    setDraftSeverity(existing?.severity || 'moderada');
    setDraftNote(existing?.note || '');
  }

  function applyZone() {
    if (!selectedDef || !onChange) return;
    const entry: BodyMapZoneEntry = {
      zoneId: selectedDef.id,
      zoneLabel: selectedDef.label,
      view: selectedDef.view,
      finding: draftFinding,
      severity: draftSeverity,
      ...(draftNote.trim() ? { note: draftNote.trim() } : {}),
    };
    const others = value.filter((e) => e.zoneId !== selectedDef.id);
    onChange([...others, entry]);
    setSelectedZoneId(null);
  }

  function removeZone(zoneId: string) {
    if (!onChange) return;
    onChange(value.filter((e) => e.zoneId !== zoneId));
    if (selectedZoneId === zoneId) setSelectedZoneId(null);
  }

  function handleZoneFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedDef || !onAttachZoneImage) return;
    const zonePayload: BodyMapZoneEntry = {
      zoneId: selectedDef.id,
      zoneLabel: selectedDef.label,
      view: selectedDef.view,
      finding: draftFinding,
      severity: draftSeverity,
      ...(draftNote.trim() ? { note: draftNote.trim() } : {}),
    };
    if (onChange) {
      const others = value.filter((x) => x.zoneId !== selectedDef.id);
      onChange([...others, zonePayload]);
    }
    onAttachZoneImage(zonePayload, file);
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-3">
      <div>
        <h5 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Icon icon="lucide:accessibility" className="h-4 w-4 text-blue-600" />
          Mapa Corporal Clínico (Silueta neutra · Vista Anterior y Posterior)
        </h5>
        {!readOnly && (
          <p className="text-[11px] text-slate-500">
            Haz clic en cualquier zona del cuerpo para registrar dolencia, sarpullido, lesión o adjuntar una foto de la zona afectada.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 max-w-md mx-auto">
        <NeutralSilhouetteSvg
          zones={ANTERIOR_ZONES}
          title="Vista Anterior (Frente)"
          value={value}
          selectedZoneId={selectedZoneId}
          onSelect={openZone}
        />
        <NeutralSilhouetteSvg
          zones={POSTERIOR_ZONES}
          title="Vista Posterior (Espalda)"
          value={value}
          selectedZoneId={selectedZoneId}
          onSelect={openZone}
        />
      </div>

      {selectedDef && !readOnly && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-blue-950">
              Zona: {selectedDef.label} ({selectedDef.view === 'anterior' ? 'Frente' : 'Espalda'})
            </div>
            <button type="button" onClick={() => setSelectedZoneId(null)} className="text-xs text-slate-500 hover:text-slate-700">
              Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Hallazgo / Síntoma</label>
              <select
                value={draftFinding}
                onChange={(e) => setDraftFinding(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                {BODY_FINDINGS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Intensidad / Severidad</label>
              <select
                value={draftSeverity}
                onChange={(e) => setDraftSeverity(e.target.value as 'leve' | 'moderada' | 'severa')}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              >
                <option value="leve">Leve</option>
                <option value="moderada">Moderada</option>
                <option value="severa">Severa</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-700">Acotación / Detalle</label>
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Ej. Sarpullido rojizo con picazón desde hace 2 días..."
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
              />
            </div>
          </div>

          {onAttachZoneImage && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-dashed border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50">
                <Icon icon="lucide:camera" className="h-3.5 w-3.5" />
                Adjuntar foto de {selectedDef.label}
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleZoneFile} className="hidden" />
              </label>
              {zoneImagePreviews[selectedDef.id] && (
                <img
                  src={zoneImagePreviews[selectedDef.id]}
                  alt={selectedDef.label}
                  className="h-10 w-10 rounded border border-slate-200 object-cover"
                />
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            {currentEntry && (
              <button
                type="button"
                onClick={() => removeZone(selectedDef.id)}
                className="rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
              >
                Quitar zona
              </button>
            )}
            <button
              type="button"
              onClick={applyZone}
              className="rounded bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
            >
              Guardar en mapa corporal
            </button>
          </div>
        </div>
      )}

      {value.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-700">Zonas marcadas ({value.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {value.map((z) => {
              const sev = SEVERITY_STYLE[z.severity ?? 'moderada'];
              return (
                <div
                  key={z.zoneId}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]"
                >
                  <span className="font-semibold text-slate-800">{z.zoneLabel}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${sev.badge}`}>{z.finding}</span>
                  {z.note && <span className="text-slate-600">· {z.note}</span>}
                  {zoneImagePreviews[z.zoneId] && (
                    <img src={zoneImagePreviews[z.zoneId]} alt={z.zoneLabel} className="h-5 w-5 rounded object-cover" />
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => removeZone(z.zoneId)}
                      className="ml-1 text-slate-400 hover:text-rose-600"
                      title="Quitar zona"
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
