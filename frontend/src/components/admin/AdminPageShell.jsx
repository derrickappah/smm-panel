import React, { memo } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const AdminSurfaceCard = memo(({ children, className = '', padding = 'p-5 sm:p-6' }) => (
  <div
    className={cn(
      'admin-bento-card w-full max-w-full overflow-hidden',
      padding,
      className
    )}
  >
    {children}
  </div>
));
AdminSurfaceCard.displayName = 'AdminSurfaceCard';

export const AdminPageHeader = memo(({ title, subtitle, count, actions, className = '' }) => (
  <div className={cn('flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5', className)}>
    <div className="min-w-0">
      <div className="flex items-center gap-2.5 flex-wrap">
        <h2 className="text-xl sm:text-[22px] font-semibold tracking-tight text-slate-900">
          {title}
        </h2>
        {count !== undefined && count !== null && (
          <span className="admin-tabular inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F2F5FB] text-slate-600 border border-slate-200/70">
            {typeof count === 'number' ? count.toLocaleString() : count}
          </span>
        )}
      </div>
      {subtitle && (
        <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>
      )}
    </div>
    {actions && (
      <div className="flex items-center gap-2 flex-wrap">
        {actions}
      </div>
    )}
  </div>
));
AdminPageHeader.displayName = 'AdminPageHeader';

export const AdminFilterBar = memo(({ children, className = '' }) => (
  <div
    className={cn(
      'admin-inset-card p-3 sm:p-3.5 mb-5 flex flex-col gap-3',
      className
    )}
  >
    {children}
  </div>
));
AdminFilterBar.displayName = 'AdminFilterBar';

export const AdminPagination = memo(({
  page,
  totalPages,
  totalItems,
  itemsPerPage = 50,
  itemLabel = 'items',
  onPageChange,
  isFetching = false,
  extraStatusText = null,
}) => {
  const safeTotalPages = Math.max(1, totalPages || 1);
  const startItem = totalItems > 0 ? (page - 1) * itemsPerPage + 1 : 0;
  const endItem = Math.min(page * itemsPerPage, totalItems);

  const pageNumbers = Array.from({ length: Math.min(5, safeTotalPages) }, (_, i) => {
    if (safeTotalPages <= 5) return i + 1;
    if (page <= 3) return i + 1;
    if (page >= safeTotalPages - 2) return safeTotalPages - 4 + i;
    return page - 2 + i;
  });

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 mt-4 border-t border-slate-100">
      <div className="text-xs sm:text-sm text-slate-500 admin-tabular">
        Showing <span className="font-medium text-slate-700">{startItem}</span> to{' '}
        <span className="font-medium text-slate-700">{endItem}</span> of{' '}
        <span className="font-medium text-slate-700">{totalItems.toLocaleString()}</span> {itemLabel}
        {isFetching && (
          <span className="ml-2 text-xs text-indigo-600 font-medium">Updating...</span>
        )}
        {extraStatusText && (
          <span className="ml-2 text-xs text-slate-400">{extraStatusText}</span>
        )}
      </div>

      <div className="flex items-center flex-wrap gap-1 sm:gap-1.5">
        <Button
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          variant="outline"
          size="sm"
          className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-full border-slate-200/90 text-slate-700 hover:bg-slate-50 text-xs"
        >
          <ChevronLeft className="w-3.5 h-3.5 sm:mr-0.5" />
          <span className="hidden sm:inline">Prev</span>
        </Button>

        <div className="flex items-center gap-1">
          {pageNumbers.map((pageNum) => (
            <button
              key={pageNum}
              type="button"
              onClick={() => onPageChange(pageNum)}
              className={cn(
                'admin-tabular h-8 sm:h-9 min-w-[32px] sm:min-w-[36px] px-2 sm:px-2.5 rounded-full text-xs font-medium transition-colors',
                page === pageNum
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              )}
            >
              {pageNum}
            </button>
          ))}
        </div>

        <Button
          onClick={() => onPageChange(Math.min(safeTotalPages, page + 1))}
          disabled={page >= safeTotalPages}
          variant="outline"
          size="sm"
          className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-full border-slate-200/90 text-slate-700 hover:bg-slate-50 text-xs"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5 sm:ml-0.5" />
        </Button>
      </div>
    </div>
  );
});
AdminPagination.displayName = 'AdminPagination';

const STATUS_STYLES = {
  completed: { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200/60', dot: 'bg-emerald-500' },
  approved: { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200/60', dot: 'bg-emerald-500' },
  active: { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200/60', dot: 'bg-emerald-500' },
  enabled: { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200/60', dot: 'bg-emerald-500' },
  processing: { bg: 'bg-indigo-50 text-indigo-700 border-indigo-200/60', dot: 'bg-indigo-500' },
  'in progress': { bg: 'bg-indigo-50 text-indigo-700 border-indigo-200/60', dot: 'bg-indigo-500' },
  pending: { bg: 'bg-amber-50 text-amber-800 border-amber-200/70', dot: 'bg-amber-500' },
  partial: { bg: 'bg-orange-50 text-orange-700 border-orange-200/70', dot: 'bg-orange-500' },
  expired: { bg: 'bg-orange-50 text-orange-700 border-orange-200/70', dot: 'bg-orange-500' },
  canceled: { bg: 'bg-rose-50 text-rose-700 border-rose-200/70', dot: 'bg-rose-500' },
  cancelled: { bg: 'bg-rose-50 text-rose-700 border-rose-200/70', dot: 'bg-rose-500' },
  rejected: { bg: 'bg-rose-50 text-rose-700 border-rose-200/70', dot: 'bg-rose-500' },
  failed: { bg: 'bg-rose-50 text-rose-700 border-rose-200/70', dot: 'bg-rose-500' },
  submission_failed: { bg: 'bg-rose-50 text-rose-700 border-rose-200/70', dot: 'bg-rose-500' },
  disabled: { bg: 'bg-slate-100 text-slate-600 border-slate-200/80', dot: 'bg-slate-400' },
  refunds: { bg: 'bg-violet-50 text-violet-700 border-violet-200/70', dot: 'bg-violet-500' },
  refunded: { bg: 'bg-violet-50 text-violet-700 border-violet-200/70', dot: 'bg-violet-500' },
};

export const AdminStatusPill = memo(({ status, label, className = '' }) => {
  const key = String(status || '').toLowerCase().trim();
  const style = STATUS_STYLES[key] || {
    bg: 'bg-slate-100 text-slate-700 border-slate-200/80',
    dot: 'bg-slate-400',
  };
  const displayLabel = label || (status ? String(status).replace(/_/g, ' ') : 'Unknown');

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border capitalize whitespace-nowrap',
        style.bg,
        className
      )}
    >
      <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', style.dot)} />
      {displayLabel}
    </span>
  );
});
AdminStatusPill.displayName = 'AdminStatusPill';
