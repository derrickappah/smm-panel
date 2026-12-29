import React from 'react';
import { useSupport } from '@/contexts/support-context';
import { Loader2 } from 'lucide-react';

export const TypingIndicator: React.FC = () => {
  const { typingIndicators, currentConversation, isAiTyping, isAdmin } = useSupport();

  if (!currentConversation) {
    return null;
  }

  // Show animated typing bubble while AI support is generating a reply (users only)
  if (!isAdmin && isAiTyping) {
    return (
      <div className="flex justify-start mb-3 px-2">
        <div className="bg-white text-gray-600 rounded-2xl rounded-tl-none border border-gray-100 shadow-sm px-4 py-2.5 flex items-center gap-2 text-sm">
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '150ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '300ms' }} />
          </span>
          <span className="text-xs text-gray-500">Support is typing...</span>
        </div>
      </div>
    );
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
