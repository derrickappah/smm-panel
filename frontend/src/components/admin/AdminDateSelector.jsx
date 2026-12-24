import React, { memo } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

const AdminDateSelector = memo(({
  selectedDate,
  todayDate,
  onDateChange,
  onRefresh,
  isRefreshing = false,
  variant = 'default',
}) => {
  const isToday = selectedDate === todayDate;

  const yesterdayDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  const isYesterday = selectedDate === yesterdayDate;

  if (variant === 'pill') {
    return (
      <div className="inline-flex items-center h-10 bg-white border border-slate-200/80 rounded-full p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <button
          type="button"
          onClick={() => onDateChange(todayDate)}
          className={cn(
            'px-2.5 h-8 text-xs font-medium rounded-full transition-colors',
            isToday
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-[#F4F6FB]'
          )}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => onDateChange(yesterdayDate)}
          className={cn(
            'px-2.5 h-8 text-xs font-medium rounded-full transition-colors',
            isYesterday
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-[#F4F6FB]'
          )}
        >
          Yesterday
        </button>
        <div className="flex items-center pl-2 pr-2 h-8 ml-0.5 border-l border-slate-200/80">
          <input
            type="date"
            max={todayDate}
            value={selectedDate}
            aria-label="Select dashboard date"
            onChange={(e) => {
              if (e.target.value) {
                onDateChange(e.target.value);
              }
            }}
            className="admin-tabular text-xs font-medium text-slate-700 bg-transparent focus:outline-none cursor-pointer w-[108px]"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="text-sm font-semibold text-slate-800 admin-tabular">
        {isToday ? 'Today' : isYesterday ? 'Yesterday' : selectedDate}
      </div>

      <div className="flex items-center gap-2">
        <div className="inline-flex items-center bg-white border border-slate-200/80 rounded-full p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <button
            type="button"
            onClick={() => onDateChange(todayDate)}
            className={cn(
              'px-3 py-1.5 text-xs font-medium rounded-full transition-colors',
              isToday
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-[#F4F6FB]'
            )}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => onDateChange(yesterdayDate)}
            className={cn(
              'px-3 py-1.5 text-xs font-medium rounded-full transition-colors',
              isYesterday
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-[#F4F6FB]'
            )}
          >
            Yesterday
          </button>
          <input
            type="date"
            max={todayDate}
            value={selectedDate}
            aria-label="Select dashboard date"
            onChange={(e) => {
              if (e.target.value) {
                onDateChange(e.target.value);
              }
            }}
            className="admin-tabular text-xs border-l border-slate-200/80 pl-2.5 pr-2 py-1 text-slate-700 bg-transparent focus:outline-none cursor-pointer"
          />
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            title="Refresh stats"
            aria-label="Refresh stats"
            className="h-9 w-9 inline-flex items-center justify-center text-slate-600 hover:text-indigo-600 bg-white border border-slate-200/80 rounded-full hover:border-indigo-300 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-indigo-600' : ''}`} />
          </button>
        )}
      </div>
    </div>
  );
});

AdminDateSelector.displayName = 'AdminDateSelector';

export default AdminDateSelector;
