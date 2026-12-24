import React, { memo } from 'react';
import { cn } from '@/lib/utils';
import VirtualizedList from '@/components/VirtualizedList';

/**
 * ResponsiveTable - Switches between desktop data table and mobile card views.
 */
const ResponsiveTable = memo(({
  items = [],
  renderTableHeader,
  renderTableRow,
  renderCard,
  className = '',
  itemHeight = 80,
  height = 600,
  useVirtualScroll = false,
  emptyMessage = 'No items found',
  minTableWidth = '1200px',
}) => {
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 px-4 rounded-2xl bg-[#F4F6FB] border border-slate-200/60">
        <p className="text-sm font-medium text-slate-500">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'rounded-2xl border border-slate-200/80 bg-white w-full max-w-full overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.02)]',
        className
      )}
    >
      {/* Desktop Table View */}
      <div className="hidden md:block w-full max-w-full">
        <div className="w-full max-w-full overflow-x-auto">
          <div style={{ minWidth: minTableWidth }} className="admin-tabular">
            {useVirtualScroll ? (
              <>
                <div className="bg-[#F6F8FC] border-b border-slate-200/80 sticky top-0 z-10 text-slate-500">
                  {renderTableHeader()}
                </div>
                <div className="max-h-[600px] overflow-y-auto">
                  <VirtualizedList
                    items={items}
                    renderItem={renderTableRow}
                    itemHeight={itemHeight}
                    height={height}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="bg-[#F6F8FC] border-b border-slate-200/80 sticky top-0 z-10 text-slate-500">
                  {renderTableHeader()}
                </div>
                <div className="max-h-[600px] overflow-y-auto">
                  <div className="divide-y divide-slate-100">
                    {items.map((item, index) => (
                      <div key={item.id || index}>
                        {renderTableRow(item, index)}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden">
        <div className="divide-y divide-slate-100">
          {items.map((item, index) => (
            <div key={item.id || index}>
              {renderCard(item, index)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

ResponsiveTable.displayName = 'ResponsiveTable';

export default ResponsiveTable;
