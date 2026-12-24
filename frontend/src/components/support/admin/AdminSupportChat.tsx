import React from 'react';
import { SupportChat } from '../SupportChat';
import { TicketHeader } from './TicketHeader';
import { ConversationHeader } from './ConversationHeader';
import { AdminNotes } from './AdminNotes';
import { UserOrdersPanel } from './UserOrdersPanel';
import { useSupport } from '@/contexts/support-context';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ConversationStatus, MessagePriority } from '@/types/support';

interface AdminSupportChatProps {
  onBackToList?: () => void;
}

export const AdminSupportChat: React.FC<AdminSupportChatProps> = ({ onBackToList }) => {
  const {
    currentTicket,
    currentConversation,
    setPriority,
    assignConversation,
    addTag,
    removeTag,
    closeConversation,
    updateConversationStatus,
  } = useSupport();

  // Prioritize conversations over tickets
  if (!currentConversation && !currentTicket) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 bg-[#f0f2f5]">
        <div className="text-center">
          <p className="text-lg font-medium">Select a conversation to view</p>
          <p className="text-sm">Active chats will appear here</p>
        </div>
      </div>
    );
  }

  const handleStatusChange = async (status: ConversationStatus) => {
    if (!currentConversation) return;
    await updateConversationStatus(currentConversation.id, status);
  };

  const activeUserId = currentConversation?.user_id || currentTicket?.user_id || null;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-shrink-0">
        {currentTicket ? (
          <TicketHeader ticket={currentTicket} onBackToList={onBackToList} />
        ) : currentConversation ? (
          <ConversationHeader
            conversation={currentConversation}
            onStatusChange={handleStatusChange}
            onPriorityChange={(priority) => setPriority(currentConversation.id, priority)}
            onAssignmentChange={(adminId) => assignConversation(currentConversation.id, adminId)}
            onAddTag={(tag) => addTag(currentConversation.id, tag)}
            onRemoveTag={(tag) => removeTag(currentConversation.id, tag)}
            onBackToList={onBackToList}
          />
        ) : null}
      </div>

      <Tabs defaultValue="chat" className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <TabsList className="mx-4 mt-4 flex-shrink-0 w-auto">
          <TabsTrigger value="chat" className="touch-manipulation">Chat</TabsTrigger>
          {activeUserId && (
            <TabsTrigger value="orders" className="touch-manipulation">Orders</TabsTrigger>
          )}
          {currentConversation && (
            <TabsTrigger value="notes" className="touch-manipulation">Admin Notes</TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="chat" className="flex-1 flex flex-col mt-0 min-h-0 overflow-hidden data-[state=inactive]:hidden">
          <SupportChat hideHeader={true} />
        </TabsContent>

        {activeUserId && (
          <TabsContent value="orders" className="flex-1 overflow-y-auto p-4 mt-0 min-h-0 data-[state=inactive]:hidden">
            <UserOrdersPanel key={activeUserId} userId={activeUserId} />
          </TabsContent>
        )}

        {currentConversation && (
          <TabsContent value="notes" className="flex-1 overflow-y-auto p-4 mt-0 min-h-0 data-[state=inactive]:hidden">
            <AdminNotes conversationId={currentConversation.id} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
};

