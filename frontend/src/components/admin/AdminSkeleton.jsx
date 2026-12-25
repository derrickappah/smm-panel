import React from 'react';

const AdminSkeleton = () => (
  <div className="admin-shell min-h-screen p-3 sm:p-4 lg:p-5">
    <div className="max-w-[1680px] mx-auto flex gap-5">
      <div className="hidden lg:flex flex-col w-[260px] shrink-0 bg-white rounded-[24px] border border-slate-200/70 p-4 h-[calc(100vh-2.5rem)] space-y-3">
        <div className="h-9 w-36 bg-slate-200/70 rounded-full animate-pulse" />
        <div className="h-9 w-full bg-[#F4F6FB] rounded-full animate-pulse" />
        <div className="space-y-2 pt-2">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-9 bg-[#F4F6FB] rounded-full animate-pulse" />
          ))}
        </div>
      </div>
      <div className="flex-1 min-w-0 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="h-8 w-56 bg-white/80 rounded-full animate-pulse" />
          <div className="flex gap-2">
            <div className="h-10 w-52 bg-white rounded-full animate-pulse" />
            <div className="h-10 w-36 bg-white rounded-full animate-pulse" />
            <div className="h-10 w-28 bg-slate-900/15 rounded-full animate-pulse" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="h-28 bg-white rounded-[20px] animate-pulse" />
          ))}
        </div>
        <div className="h-60 bg-white rounded-[24px] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-72 bg-white rounded-[24px] animate-pulse" />
          ))}
        </div>
      </div>
    </div>
  </div>
);

export default AdminSkeleton;
