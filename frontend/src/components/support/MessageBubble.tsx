import React, { useState, useEffect } from 'react';
import { Check, CheckCheck, File, FileText, Image, Download, ExternalLink, AlertCircle, Bot } from 'lucide-react';
import { MessageActions } from './MessageActions';
import { useSupport } from '@/contexts/support-context';
import { useUserRole } from '@/hooks/useUserRole';
import { supabase } from '@/lib/supabase';
import './imessage.css';
import type { Message } from '@/types/support';
import { formatDistanceToNow } from 'date-fns';

interface MessageBubbleProps {
  message: Message;
  isLastInGroup?: boolean;
  isLastOutgoing?: boolean;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  isLastInGroup = true,
  isLastOutgoing = false,
}) => {
  const { isAdmin, editMessage, deleteMessage } = useSupport();
  const { data: userRole } = useUserRole();
  const isOwnMessage = isAdmin
    ? message.sender_role === 'admin'
    : message.sender_id === userRole?.userId;
  // Admins can edit/delete any message, users can only edit their own user messages
  const canEdit = isAdmin || (isOwnMessage && message.sender_role === 'user');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(true);
  const [imageError, setImageError] = useState(false);

  const formatTime = (timestamp: string) => {
    try {
      return formatDistanceToNow(new Date(timestamp), { addSuffix: true });
    } catch {
      return new Date(timestamp).toLocaleTimeString();
    }
  };

  const getSafeAttachmentUrl = (rawUrl?: string | null): string | null => {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol === 'https:') {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  };

  const handleImageClick = (url: string) => {
    const safeUrl = getSafeAttachmentUrl(url);
    if (!safeUrl) return;
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  };

  const handleFileDownload = (url: string, filename?: string) => {
    const safeUrl = getSafeAttachmentUrl(url);
    if (!safeUrl) return;
    const link = document.createElement('a');
    link.href = safeUrl;
    link.download = filename || 'attachment';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Extract filename from URL if possible
  const getFilenameFromUrl = (url: string): string => {
    try {
      const urlParts = url.split('/');
      const filename = urlParts[urlParts.length - 1];
      // Remove query parameters if any
      const cleanFilename = filename.split('?')[0];
      // Try to decode if it's encoded
      return decodeURIComponent(cleanFilename) || 'Attachment';
    } catch {
      return 'Attachment';
    }
  };

  // Get file extension and icon
  const getFileInfo = (url: string) => {
    const filename = getFilenameFromUrl(url);
    const extension = filename.split('.').pop()?.toLowerCase() || '';
    let icon = File;
    let typeLabel = 'File';

    if (['pdf'].includes(extension)) {
      icon = FileText;
      typeLabel = 'PDF';
    } else if (['doc', 'docx'].includes(extension)) {
      icon = FileText;
      typeLabel = 'Document';
    } else {
      icon = File;
      typeLabel = extension.toUpperCase() || 'File';
    }

    return { filename, extension, icon: icon, typeLabel };
  };

  // Check if content is just whitespace or the attachment placeholder
  const isAttachmentOnly = !message.content.trim() || message.content.trim() === '📎 Attachment';

  // Generate signed URL for images in private bucket
  useEffect(() => {
    if (message.attachment_type === 'image' && message.attachment_url) {
      // Extract file path from URL
      // URL format: https://project.supabase.co/storage/v1/object/public/support-attachments/support/conversation_id/filename
      // or: https://project.supabase.co/storage/v1/object/sign/support-attachments/support/conversation_id/filename
      let filePath = '';
      try {
        const url = new URL(message.attachment_url);
        // Try to extract path after bucket name
        const pathMatch = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/support-attachments\/(.+)$/);
        if (pathMatch) {
          filePath = pathMatch[1];
        } else {
          // Fallback: extract from full path
          const parts = url.pathname.split('/');
          const bucketIndex = parts.findIndex(p => p === 'support-attachments');
          if (bucketIndex !== -1 && bucketIndex < parts.length - 1) {
            filePath = parts.slice(bucketIndex + 1).join('/');
          } else {
            // Last resort: use the last part of the URL
            filePath = message.attachment_url.split('support-attachments/').pop() || '';
          }
        }
      } catch {
        // If URL parsing fails, try to extract from string
        const match = message.attachment_url.match(/support-attachments\/(.+)$/);
        filePath = match ? match[1] : message.attachment_url.split('/').slice(-2).join('/');
      }

      // Generate signed URL (valid for 1 hour)
      if (filePath) {
        supabase.storage
          .from('support-attachments')
          .createSignedUrl(filePath, 3600)
          .then(({ data, error }) => {
            if (error) {
              console.error('Error creating signed URL:', error);
              // Fallback to original URL only if safe https URL
              setImageUrl(getSafeAttachmentUrl(message.attachment_url));
            } else {
              setImageUrl(getSafeAttachmentUrl(data.signedUrl));
            }
            setImageLoading(false);
          })
          .catch((error) => {
            console.error('Error creating signed URL:', error);
            // Fallback to original URL only if safe https URL
            setImageUrl(getSafeAttachmentUrl(message.attachment_url));
            setImageLoading(false);
          });
      } else {
        // If we can't extract path, use original URL only if safe https URL
        setImageUrl(getSafeAttachmentUrl(message.attachment_url));
        setImageLoading(false);
      }
    } else {
      setImageUrl(null);
      setImageLoading(false);
    }
  }, [message.attachment_url, message.attachment_type]);  return (
    <div className={`flex flex-col ${isOwnMessage ? 'items-end' : 'items-start'} ${isLastInGroup ? 'mb-2.5' : 'mb-0.5'} px-2 group`}>
      <div
        className={`imsg-bubble max-w-[78%] sm:max-w-[72%] ${
          isOwnMessage ? 'imsg-me' : 'imsg-them'
        } ${isLastInGroup ? 'imsg-tail' : ''}`}
      >
        {/* AI Assistant Tag (Admin only) */}
        {isAdmin && message.is_ai_generated && (
          <div className="flex items-center gap-1 mb-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide ${
                isOwnMessage
                  ? 'bg-white/20 text-white'
                  : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
              }`}
            >
              <Bot className="w-3 h-3" />
              AI Assistant
            </span>
          </div>
        )}

        {/* Drop Issue Red Tag */}
        {message.is_drop_issue && (
          <div className="flex items-center gap-1 mb-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase shadow-xs ${
                isOwnMessage
                  ? 'bg-red-500 text-white'
                  : 'bg-red-600 text-white'
              }`}
            >
              <AlertCircle className="w-3 h-3" />
              Drop Issue
            </span>
          </div>
        )}

        {/* Attachment - Show first if it exists */}
        {message.attachment_url && (
          <div className={`${isAttachmentOnly ? '' : 'mb-2'}`}>
            {message.attachment_type === 'image' ? (
              <div className="relative overflow-hidden rounded-xl bg-black/5">
                {imageLoading ? (
                  <div className="flex items-center justify-center p-8">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-current opacity-50"></div>
                  </div>
                ) : imageError || !imageUrl ? (
                  <div
                    className="flex items-center gap-2 p-3 rounded-xl bg-black/5 hover:bg-black/10 transition-colors cursor-pointer"
                    onClick={() => handleImageClick(message.attachment_url!)}
                  >
                    <Image className="w-5 h-5 text-gray-500" />
                    <span className="text-sm font-medium truncate">View Image</span>
                  </div>
                ) : (
                  <img
                    src={imageUrl}
                    alt="Attachment"
                    className="max-w-full max-h-80 h-auto rounded-xl cursor-pointer transition-transform hover:scale-[1.02]"
                    onClick={() => handleImageClick(imageUrl)}
                    onError={() => setImageError(true)}
                  />
                )}
              </div>
            ) : (
              <div
                className={`flex items-center gap-3 p-3 rounded-xl transition-all cursor-pointer ${
                  isOwnMessage ? 'bg-white/10 hover:bg-white/20' : 'bg-gray-50 hover:bg-gray-100'
                }`}
                onClick={() => handleFileDownload(message.attachment_url!, getFilenameFromUrl(message.attachment_url!))}
              >
                <div className={`p-2 rounded-lg ${isOwnMessage ? 'bg-white/20' : 'bg-white shadow-sm'}`}>
                  {React.createElement(getFileInfo(message.attachment_url!).icon, {
                    className: `w-5 h-5 ${isOwnMessage ? 'text-white' : 'text-indigo-600'}`,
                  })}
                </div>
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold truncate ${isOwnMessage ? 'text-white' : 'text-gray-900'}`}>
                    {getFilenameFromUrl(message.attachment_url!)}
                  </div>
                  <div className={`text-[10px] uppercase font-bold tracking-wider ${isOwnMessage ? 'text-indigo-100' : 'text-gray-500'}`}>
                    {getFileInfo(message.attachment_url!).typeLabel}
                  </div>
                </div>
                <Download className={`w-5 h-5 ${isOwnMessage ? 'text-white/70' : 'text-gray-400'}`} />
              </div>
            )}
          </div>
        )}

        {/* Message content */}
        {!isAttachmentOnly && (
          <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
            {message.content.split(/(https?:\/\/[^\s]+)/g).map((part, idx) => {
              if (/^https?:\/\//i.test(part)) {
                const cleanUrl = part.replace(/[.,!?;:)]+$/, '');
                const trailing = part.slice(cleanUrl.length);
                return (
                  <React.Fragment key={idx}>
                    <a
                      href={cleanUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`underline font-medium break-all ${
                        isOwnMessage ? 'text-white hover:text-indigo-100' : 'text-indigo-600 hover:text-indigo-800'
                      }`}
                    >
                      {cleanUrl}
                    </a>
                    {trailing}
                  </React.Fragment>
                );
              }
              return <React.Fragment key={idx}>{part}</React.Fragment>;
            })}
          </div>
        )}

        {/* Footer: Show timestamp for admins only; users see clean iMessage "Delivered" / "Read" below */}
        {isAdmin && (
          <div
            className={`flex items-center justify-end gap-1.5 mt-1 opacity-75 ${
              isOwnMessage ? 'text-blue-100' : 'text-gray-500'
            }`}
          >
            <span className="text-[10px] font-medium">{formatTime(message.created_at)}</span>
            {isOwnMessage && (
              <span className="flex-shrink-0">
                {message.read_at ? (
                  <CheckCheck className="w-3.5 h-3.5 text-white" title="Read" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-blue-200" title="Sent" />
                )}
              </span>
            )}
          </div>
        )}

        {/* Message Actions - Subtle on hover */}
        {canEdit && (
          <div className="absolute -right-12 top-0 opacity-0 group-hover:opacity-100 transition-opacity">
            <MessageActions
              messageId={message.id}
              content={message.content}
              onEdit={editMessage}
              onDelete={deleteMessage}
            />
          </div>
        )}
      </div>
      {!isAdmin && isOwnMessage && isLastOutgoing && (
        <span className="text-[11px] font-medium text-[#8E8E93] mt-1 mr-1">
          {message.read_at ? 'Read' : 'Delivered'}
        </span>
      )}
    </div>
  );
};

