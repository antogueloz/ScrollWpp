import { ReactNode, type TableHTMLAttributes, type TdHTMLAttributes, type ThHTMLAttributes } from 'react';

export interface Column<T> {
  key: string;
  header: string;
  render: (item: T, index: number) => ReactNode;
  className?: string;
  headerClassName?: string;
  cellClassName?: string;
  hideOnMobile?: boolean;
}

export interface DataTableCardsProps<T> {
  items: T[];
  columns: Column<T>[];
  keyExtractor: (item: T) => string;
  emptyMessage?: string;
  emptyIcon?: ReactNode;
  loading?: boolean;
  loadingMessage?: string;
  cardTitleKey?: string | ((item: T) => string);
  cardSubtitleKey?: string | ((item: T) => string);
  cardActions?: (item: T) => ReactNode;
  className?: string;
  tableClassName?: string;
  onRowClick?: (item: T) => void;
  striped?: boolean;
  compact?: boolean;
}

function DefaultEmptyIcon() {
  return (
    <svg className="h-14 w-14 text-slate-300 dark:text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

function SkeletonRow({ columns, compact }: { columns: Column<any>[]; compact?: boolean }) {
  return (
    <div className="table-card animate-pulse" aria-hidden="true">
      <div className="table-card-header">
        <div className="skeleton h-5 w-1/3 rounded" />
        <div className="skeleton h-4 w-1/4 rounded" />
      </div>
      <div className="table-card-body space-y-2">
        {columns.slice(0, compact ? 3 : 5).map((col, i) => (
          <div key={col.key} className="flex items-center justify-between gap-3 py-1.5">
            <span className="skeleton h-4 w-24 rounded" />
            <span className="skeleton h-4 w-20 rounded text-right" />
          </div>
        ))}
      </div>
      <div className="table-card-actions">
        <div className="skeleton h-8 w-20 rounded" />
        <div className="skeleton h-8 w-20 rounded" />
      </div>
    </div>
  );
}

export function DataTableCards<T>({
  items,
  columns,
  keyExtractor,
  emptyMessage = 'No hay registros disponibles.',
  emptyIcon,
  loading = false,
  loadingMessage = 'Cargando...',
  cardTitleKey,
  cardSubtitleKey,
  cardActions,
  className = '',
  tableClassName = '',
  onRowClick,
  striped = true,
  compact = false,
}: DataTableCardsProps<T>) {
  const visibleColumns = columns.filter((c) => !c.hideOnMobile);
  const desktopColumns = columns;

  if (loading) {
    return (
      <div className={`table-responsive ${className}`} role="status" aria-live="polite">
        <div className="hidden md:block">
          <table className={`w-full border-collapse ${tableClassName}`} aria-busy="true">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                {desktopColumns.map((col) => (
                  <th key={col.key} className={`border-b border-slate-200 px-4 py-3 ${col.headerClassName || ''}`} scope="col">
                    <div className="skeleton h-4 w-full max-w-xs rounded" />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className={striped ? 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50' : ''}>
                  {desktopColumns.map((col) => (
                    <td key={col.key} className={`px-4 py-3 ${col.cellClassName || ''}`}>
                      <div className="skeleton h-4 w-full max-w-xs rounded" />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-cards md:hidden space-y-3" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <SkeletonRow key={i} columns={visibleColumns} compact={compact} />
          ))}
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={`table-responsive ${className}`}>
        <div className="empty-state" role="status">
          {emptyIcon || <DefaultEmptyIcon />}
          <div className="empty-state-title">{emptyMessage}</div>
        </div>
      </div>
    );
  }

  const getCardTitle = (item: T) => {
    if (typeof cardTitleKey === 'function') return cardTitleKey(item);
    if (cardTitleKey) return String((item as any)[cardTitleKey]);
    return keyExtractor(item);
  };

  const getCardSubtitle = (item: T) => {
    if (typeof cardSubtitleKey === 'function') return cardSubtitleKey(item);
    if (cardSubtitleKey) return String((item as any)[cardSubtitleKey]);
    return '';
  };

  return (
    <div className={`table-responsive ${className}`} role="region" aria-label="Tabla de datos" tabIndex={0}>
      {/* Desktop Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700 dark:bg-slate-800">
        <table className={`w-full border-collapse ${tableClassName}`}>
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
            <tr>
              {desktopColumns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`border-b border-slate-200 px-4 py-3 ${col.headerClassName || ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {items.map((item, index) => (
              <tr
                key={keyExtractor(item)}
                className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/50 ${striped && index % 2 === 1 ? 'bg-slate-50/30 dark:bg-slate-800/30' : ''} ${onRowClick ? 'cursor-pointer' : ''}`}
                onClick={() => onRowClick?.(item)}
              >
                {desktopColumns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-4 py-3 ${col.cellClassName || ''}`}
                  >
                    {col.render(item, index)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="table-cards md:hidden space-y-3" role="list">
        {items.map((item, index) => (
          <article
            key={keyExtractor(item)}
            className={`table-card ${onRowClick ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50' : ''}`}
            role="listitem"
            onClick={() => onRowClick?.(item)}
          >
            <header className="table-card-header">
              <div className="min-w-0 flex-1">
                <div className="table-card-title truncate">{getCardTitle(item)}</div>
                {getCardSubtitle(item) && (
                  <div className="table-card-subtitle truncate">{getCardSubtitle(item)}</div>
                )}
              </div>
            </header>
            <div className="table-card-body">
              {visibleColumns.map((col) => (
                <div key={col.key} className="table-card-row">
                  <span className="table-card-label">{col.header}</span>
                  <span className="table-card-value truncate max-w-[60%]">{col.render(item, index)}</span>
                </div>
              ))}
            </div>
            {(cardActions || visibleColumns.some((c) => c.key === 'actions')) && (
              <footer className="table-card-actions">
                {cardActions ? cardActions(item) : null}
              </footer>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

// Simplified version for simple lists
export interface SimpleListCardProps<T> {
  items: T[];
  keyExtractor: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  emptyMessage?: string;
  emptyIcon?: ReactNode;
  loading?: boolean;
  className?: string;
}

export function SimpleListCard<T>({
  items,
  keyExtractor,
  renderItem,
  emptyMessage = 'No hay elementos.',
  emptyIcon,
  loading = false,
  className = '',
}: SimpleListCardProps<T>) {
  if (loading) {
    return (
      <div className={`${className} space-y-3`} role="status" aria-live="polite">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="card animate-pulse">
            <div className="flex items-center gap-3">
              <div className="skeleton h-10 w-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-1/3 rounded" />
                <div className="skeleton h-3 w-1/2 rounded" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={className}>
        <div className="empty-state" role="status">
          {emptyIcon || <DefaultEmptyIcon />}
          <div className="empty-state-title">{emptyMessage}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`${className} space-y-3`} role="list">
      {items.map((item) => (
        <div key={keyExtractor(item)} className="card-hover" role="listitem">
          {renderItem(item)}
        </div>
      ))}
    </div>
  );
}