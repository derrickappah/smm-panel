import React from 'react';
import { useSupport } from '@/contexts/support-context';
import { Loader2 } from 'lucide-react';

export const TypingIndicator: React.FC = () => {
  const { typingIndicators, currentConversation, isAiTyping, isAdmin } = useSupport();

  // Show iMessage-style typing bubble while support is replying (users only)
  if (!isAdmin && isAiTyping) {
    return (
      <div className="flex justify-start mb-3 px-1">
        <div className="bg-[#E9E9EB] text-gray-500 rounded-[20px] rounded-bl-[5px] px-3.5 py-2.5 flex items-center">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#8E8E93] animate-pulse" style={{ animationDelay: '0ms' }} />
            <span className="w-2 h-2 rounded-full bg-[#8E8E93] animate-pulse" style={{ animationDelay: '200ms' }} />
            <span className="w-2 h-2 rounded-full bg-[#8E8E93] animate-pulse" style={{ animationDelay: '400ms' }} />
          </span>
        </div>
      </div>
    );
  }

  if (!currentConversation) {
    return null;
  }

  const typingUsers = typingIndicators.filter(
    (indicator) => indicator.conversation_id === currentConversation.id && indicator.is_typing
  );

  if (typingUsers.length === 0) {
    return null;
  }

  return (
    <div className="flex items-center gap-2 px-4 py-2 text-sm text-gray-500">
      <Loader2 className="w-4 h-4 animate-spin" />
      <span>
        {typingUsers.length === 1
          ? `${typingUsers[0].user?.name || 'Someone'} is typing...`
          : 'Multiple people are typing...'}
      </span>
    </div>
  );
};
