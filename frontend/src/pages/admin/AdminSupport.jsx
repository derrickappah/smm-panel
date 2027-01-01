import React, { useState, useEffect, useRef } from 'react';
import { SupportProvider, useSupport } from '@/contexts/support-context';
import { AdminSupportChat } from '@/components/support/admin/AdminSupportChat';
import { ConversationsList } from '@/components/support/admin/ConversationsList';
import { ConversationSearch } from '@/components/support/admin/ConversationSearch';

const AdminSupportContent = ({ defaultStatusFilter = undefined }) => {
  const {
    conversations,
    currentConversation,
    loadAllConversations,
    loadMoreConversations,
    selectConversation,
    hasMoreConversations,
    isLoadingMoreConversations,
  } = useSupport();

  // Ensure conversations is always an array
  const safeConversations = Array.isArray(conversations) ? conversations : [];

  const [filters, setFilters] = useState({
    status: defaultStatusFilter,
    priority: undefined,
    assigned_to: undefined,
    search: '',
  });

  useEffect(() => {
    setFilters((prev) => ({ ...prev, status: defaultStatusFilter }));
  }, [defaultStatusFilter]);
  const [mobileView, setMobileView] = useState('list');
  const userNavigatedBackRef = useRef(false);

  useEffect(() => {
    loadAllConversations();
  }, [loadAllConversations]);

  // If no conversation selected and we're in chat view on mobile, go back to list
  useEffect(() => {
    if (!currentConversation && mobileView === 'chat') {
      const isMobile = window.matchMedia('(max-width: 767px)').matches;
      if (isMobile) {
        setMobileView('list');
        userNavigatedBackRef.current = false;
      }
    }
  }, [currentConversation, mobileView]);

  const handleSelectConversation = (conversationId) => {
    selectConversation(conversationId);
    // On mobile, switch to chat view when a conversation is selected
    const isMobile = window.matchMedia('(max-width: 767px)').matches;
    if (isMobile) {
      setMobileView('chat');
      userNavigatedBackRef.current = false;
    }
  };

  const handleBackToList = () => {
    const isMobile = window.matchMedia('(max-width: 767px)').matches;
    if (isMobile) {
      setMobileView('list');
      userNavigatedBackRef.current = true;
    }
  };

  return (
    <div className="admin-bento-card w-full max-w-full overflow-hidden flex flex-col h-[calc(100vh-7.25rem)] min-h-[560px]">
      {/* Mobile View - Toggle between list and chat */}
      <div className="md:hidden flex flex-1 min-h-0">
        {mobileView === 'list' ? (
          <div className="w-full flex flex-col bg-white">
            <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">Conversations</h2>
              <span className="admin-tabular text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#F4F6FB] text-slate-600">
                {safeConversations.length}
              </span>
            </div>
            <ConversationSearch filters={filters} onFiltersChange={setFilters} />
            <div className="flex-1 min-h-0 overflow-hidden">
              <ConversationsList
                conversations={safeConversations}
                currentConversationId={currentConversation?.id || null}
                onSelectConversation={handleSelectConversation}
                filters={filters}
                hasMoreConversations={hasMoreConversations}
                isLoadingMoreConversations={isLoadingMoreConversations}
                onLoadMore={loadMoreConversations}
              />
            </div>
          </div>
        ) : (
          <div className="w-full flex flex-col overflow-hidden min-h-0">
            <AdminSupportChat onBackToList={handleBackToList} />
          </div>
        )}
      </div>

      {/* Desktop View - Side-by-side layout */}
      <div className="hidden md:flex flex-1 min-h-0">
        {/* Sidebar - Conversations List */}
        <div className="md:w-80 border-r border-slate-200/70 flex flex-col bg-[#F8FAFD]">
          <div className="px-4 py-3.5 border-b border-slate-200/70 flex items-center justify-between bg-white">
            <h2 className="text-base font-semibold tracking-tight text-slate-900">Conversations</h2>
            <span className="admin-tabular text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-indigo-700">
              {safeConversations.length}
            </span>
          </div>
          <ConversationSearch filters={filters} onFiltersChange={setFilters} />
          <div className="flex-1 min-h-0 overflow-hidden">
            <ConversationsList
              conversations={safeConversations}
              currentConversationId={currentConversation?.id || null}
              onSelectConversation={selectConversation}
              filters={filters}
              hasMoreConversations={hasMoreConversations}
              isLoadingMoreConversations={isLoadingMoreConversations}
              onLoadMore={loadMoreConversations}
            />
          </div>
        </div>

        {/* Main Chat Area */}
        <div className="flex-1 flex flex-col overflow-hidden min-h-0 bg-white">
          <AdminSupportChat />
        </div>
      </div>
    </div>
  );
};

const AdminSupport = ({ defaultStatusFilter = undefined }) => {
  return (
    <SupportProvider>
      <AdminSupportContent defaultStatusFilter={defaultStatusFilter} />
    </SupportProvider>
  );
};

export default AdminSupport;

