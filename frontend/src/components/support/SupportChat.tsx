import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowUp, ChevronUp, ChevronLeft, ChevronRight, Paperclip, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSupport } from '@/contexts/support-context';
import { MessageBubble } from './MessageBubble';
import { TypingIndicator } from './TypingIndicator';
import { FileUpload } from './FileUpload';
import { MessageSearch } from './MessageSearch';
import { ConnectionStatus } from './ConnectionStatus';
import { toast } from 'sonner';
import type { AttachmentType } from '@/types/support';
import { QuickRepliesPopover } from './admin/QuickRepliesPopover';

interface SupportChatProps {
  hideHeader?: boolean;
}

export const SupportChat: React.FC<SupportChatProps> = ({ hideHeader = false }) => {
  const navigate = useNavigate();
  const {
    currentTicket,
    currentConversation,
    messages,
    isLoadingMessages,
    isLoadingMoreMessages,
    hasMoreMessages,
    loadMoreMessages,
    sendMessage,
    setTyping,
    isLoadingTickets,
    isLoadingConversations,
    isAdmin,
    isAdminOnline,
    isAiTyping,
    getOrCreateConversation,
    selectConversation,
  } = useSupport();

  const [searchParams] = useSearchParams();
  const isDropIssueRoute = searchParams.get('topic') === 'drop' || searchParams.get('type') === 'drop';

  const [messageContent, setMessageContent] = useState('');
  const [showFileUpload, setShowFileUpload] = useState(false);
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [attachmentType, setAttachmentType] = useState<AttachmentType | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isAtBottomRef = useRef(true);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Auto-scroll to bottom on new messages or when typing indicator appears
  useEffect(() => {
    if (isAtBottomRef.current && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isAiTyping]);

  // Track scroll position
  const handleScroll = useCallback(() => {
    if (!messagesContainerRef.current) return;

    const navigate = useNavigate();
  const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
    isAtBottomRef.current = isNearBottom;
  }, []);

  // Handle file upload complete
  const handleFileUploadComplete = useCallback(
    (result: { url: string; type: AttachmentType; filename: string }) => {
      setAttachmentUrl(result.url);
      setAttachmentType(result.type);
      setShowFileUpload(false);
      toast.success('File ready to send');
    },
    []
  );

  // Handle send message
  const handleSendMessage = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();

      if (!messageContent.trim() && !attachmentUrl) {
        return;
      }

      // Check ticket status if using tickets
      if (currentTicket) {
        if (!isAdmin && currentTicket.status !== 'Replied') {
          toast.error('Please wait for admin reply before sending another message');
          return;
        }
        if (currentTicket.status === 'Closed') {
          toast.error('This ticket is closed');
          return;
        }
      }

      let activeConv = currentConversation;
      if (!currentTicket && !activeConv) {
        activeConv = await getOrCreateConversation();
        if (activeConv) {
          await selectConversation(activeConv.id, activeConv);
        }
      }

      if (!currentTicket && !activeConv) {
        toast.error('No ticket or conversation selected');
        return;
      }

      // If there's an attachment but no text, use a minimal placeholder
      const content = messageContent.trim() || (attachmentUrl ? ' ' : '');
      await sendMessage(content, attachmentUrl || undefined, attachmentType || undefined, isDropIssueRoute);

      // Clear form
      setMessageContent('');
      setAttachmentUrl(null);
      setAttachmentType(null);
      setShowFileUpload(false);

      // Clear typing indicator (only for conversations)
      if (activeConv && typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        await setTyping(activeConv.id, false);
      }
    },
    [messageContent, attachmentUrl, attachmentType, currentTicket, currentConversation, sendMessage, setTyping, isAdmin, isDropIssueRoute, getOrCreateConversation, selectConversation]
  );

  // Handle typing indicator (only for conversations)
  const handleInputChange = useCallback(
    (value: string) => {
      setMessageContent(value);

      // Only set typing for conversations, not tickets
      if (!currentConversation || currentTicket) return;

      // Clear existing timeout
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      // Set typing indicator
      if (value.trim()) {
        setTyping(currentConversation.id, true);
        typingTimeoutRef.current = setTimeout(() => {
          setTyping(currentConversation.id, false);
        }, 3000);
      } else {
        setTyping(currentConversation.id, false);
      }
    },
    [currentConversation, currentTicket, setTyping]
  );

  // Handle inserting quick reply
  const handleSelectQuickReply = useCallback(
    (replyText: string) => {
      setMessageContent(replyText);
      handleInputChange(replyText);
      if (textareaRef.current) {
        textareaRef.current.focus();
        setTimeout(() => {
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = textareaRef.current.scrollHeight + 'px';
          }
        }, 0);
      }
    },
    [handleInputChange]
  );

  // Determine if input should be disabled
  const isInputDisabled = currentTicket
    ? (!isAdmin && currentTicket.status !== 'Replied') || currentTicket.status === 'Closed'
    : false;

  // Get status message
  const getStatusMessage = () => {
    if (!currentTicket) return null;
    if (currentTicket.status === 'Pending') {
      return 'Waiting for admin reply...';
    }
    if (currentTicket.status === 'Closed') {
      return 'This ticket is closed';
    }
    return null;
  };



  const formatDateDivider = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    const isSameDay = (a: Date, b: Date) =>
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
    if (isSameDay(d, now)) return 'Today';
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (isSameDay(d, yesterday)) return 'Yesterday';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-white relative font-[-apple-system,BlinkMacSystemFont,'SF_Pro_Text','Segoe_UI',Roboto,sans-serif]">
      {/* iMessage Header - Only show if not hidden */}
      {!hideHeader && (
        <div className="flex-shrink-0 bg-[#F7F7F7]/95 backdrop-blur-md border-b border-gray-200/80 px-3 py-2 flex items-center justify-between z-30 sticky top-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="flex items-center text-[#007AFF] hover:opacity-75 transition-opacity p-1 -ml-1"
            aria-label="Go back"
          >
            <ChevronLeft className="w-7 h-7 stroke-[2.2]" />
          </button>

          <div className="flex flex-col items-center justify-center flex-1 min-w-0">
            <div
              className="w-[52px] h-[52px] rounded-full flex items-center justify-center text-white font-semibold text-[18px]"
              style={{ background: 'linear-gradient(135deg, #9aa4b2, #6b7585)' }}
            >
              BS
            </div>
            <div className="flex items-center gap-0.5 mt-1">
              <span className="text-[12px] font-medium text-black truncate">BoostUp Support</span>
              <span className="text-[#8e8e93] text-[12px]">›</span>
            </div>
          </div>

          <div className="w-8 flex justify-end">
            <MessageSearch />
          </div>
        </div>
      )}

      {/* Messages area */}
      <div
        ref={messagesContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 bg-white scroll-smooth"
        style={{ scrollbarWidth: 'thin' }}
      >
        {hasMoreMessages && (
          <div className="flex justify-center mb-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={loadMoreMessages}
              disabled={isLoadingMoreMessages}
              className="text-[#8E8E93] hover:text-gray-700 hover:bg-gray-100 rounded-full text-xs"
            >
              <ChevronUp className="w-3.5 h-3.5 mr-1" />
              {isLoadingMoreMessages ? 'Loading...' : 'Load older messages'}
            </Button>
          </div>
        )}

        {isLoadingMessages && messages.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <div className="w-7 h-7 border-2 border-gray-200 border-t-[#007AFF] rounded-full animate-spin"></div>
          </div>
        ) : !isLoadingMessages && messages.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[#8E8E93]">
            <div className="text-sm">No messages yet. Say hi!</div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto">
            {messages.map((message, idx) => {
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
              const currDay = new Date(message.created_at).toDateString();
              const prevDay = prevMsg ? new Date(prevMsg.created_at).toDateString() : null;
              const showDateDivider = currDay !== prevDay;
              const isLastInGroup = !nextMsg || nextMsg.sender_role !== message.sender_role || new Date(nextMsg.created_at).toDateString() !== currDay;
              const isLastOutgoing =
                idx === messages.length - 1 &&
                (isAdmin ? message.sender_role === 'admin' : message.sender_role === 'user');

              return (
                <div key={message.id} id={`message-${message.id}`}>
                  {showDateDivider && (
                    <div className="flex justify-center my-3">
                      <span className="text-[11px] font-medium text-[#8E8E93]">
                        {formatDateDivider(message.created_at)}
                      </span>
                    </div>
                  )}
                  <MessageBubble
                    message={message}
                    isLastInGroup={isLastInGroup}
                    isLastOutgoing={isLastOutgoing}
                  />
                </div>
              );
            })}
            {!currentTicket && <TypingIndicator />}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* File Upload Area (Admins only) */}
      {isAdmin && showFileUpload && (currentTicket || currentConversation) && (
        <div className="absolute bottom-20 left-4 right-4 z-20 bg-white rounded-lg shadow-xl p-4 border border-gray-200 animate-in slide-in-from-bottom-4">
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm font-medium text-gray-700">Attach File</span>
            <Button variant="ghost" size="sm" onClick={() => setShowFileUpload(false)}>
              <X className="w-4 h-4" />
            </Button>
          </div>
          <FileUpload
            conversationId={currentConversation?.id || currentTicket?.id}
            onUploadComplete={handleFileUploadComplete}
          />
        </div>
      )}

      {/* iMessage Input Area */}
      <div className="bg-[#f9f9f9] px-3 py-2.5 flex-shrink-0 border-t border-[#d1d1d6]">
        {attachmentUrl && (
          <div className="mb-2 mx-2 p-2 bg-gray-50 rounded-xl border border-gray-200 flex items-center gap-2 text-sm text-gray-600">
            <Paperclip className="w-4 h-4 text-[#007AFF]" />
            <span className="flex-1 truncate">File attached</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAttachmentUrl(null);
                setAttachmentType(null);
              }}
              className="h-7 w-7 p-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        )}
        <form onSubmit={handleSendMessage} className="flex gap-2 items-end max-w-3xl mx-auto">
          {isAdmin && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowFileUpload(!showFileUpload)}
              className="h-9 w-9 p-0 rounded-full text-gray-500 hover:bg-gray-100 flex-shrink-0 mb-0.5"
              aria-label="Attach file"
            >
              <Paperclip className="w-5 h-5 rotate-45" />
            </Button>
          )}

          {isAdmin && (
            <QuickRepliesPopover onSelectReply={handleSelectQuickReply} />
          )}

          <div className="flex-1 bg-white rounded-full flex items-end pl-4 pr-1.5 py-1 border border-[#D1D1D6] focus-within:border-[#007AFF]/60 transition-colors">
            <textarea
              ref={textareaRef}
              rows={1}
              placeholder="Type a message"
              value={messageContent}
              onChange={(e) => {
                handleInputChange(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              className="flex-1 bg-transparent border-none focus:outline-none focus:ring-0 py-1.5 text-[15px] text-gray-900 placeholder:text-[#8E8E93] max-h-28 resize-none leading-snug"
              style={{ minHeight: '32px' }}
            />

            <button
              type="submit"
              disabled={!messageContent.trim() && !attachmentUrl}
              className={`h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0 transition-all mb-0.5 ${
                messageContent.trim() || attachmentUrl
                  ? 'bg-[#007AFF] hover:bg-[#0066D6] text-white'
                  : 'bg-[#C7C7CC] text-white cursor-not-allowed'
              }`}
              aria-label="Send message"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.6]" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

