import React, { useState, useEffect } from 'react';
import { ChevronDown, ChevronUp, ArrowLeft, Bot, BotOff, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useSupport } from '@/contexts/support-context';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConnectionStatus } from '../ConnectionStatus';
import { PrioritySelector } from './PrioritySelector';
import { ConversationAssignment } from './ConversationAssignment';
import { ConversationTags } from './ConversationTags';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Conversation, ConversationStatus, MessagePriority } from '@/types/support';

interface ConversationHeaderProps {
  conversation: Conversation;
  onStatusChange: (status: ConversationStatus) => void;
  onPriorityChange: (priority: MessagePriority) => void;
  onAssignmentChange: (adminId: string) => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  disabled?: boolean;
  onBackToList?: () => void;
}

export const ConversationHeader: React.FC<ConversationHeaderProps> = ({
  conversation,
  onStatusChange,
  onPriorityChange,
  onAssignmentChange,
  onAddTag,
  onRemoveTag,
  disabled = false,
  onBackToList,
}) => {
  const { loadMessages, loadAllConversations } = useSupport();
  const [isCollapsed, setIsCollapsed] = useState(true); // Collapsed by default
  const [aiPaused, setAiPaused] = useState(Boolean(conversation.ai_paused));
  const [isTogglingAi, setIsTogglingAi] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const handleClearConversation = async () => {
    if (!window.confirm('Clear all messages in this conversation? This cannot be undone.')) {
      return;
    }
    setIsClearing(true);
    try {
      const { error: msgErr } = await supabase
        .from('messages')
        .delete()
        .eq('conversation_id', conversation.id);
      if (msgErr) throw msgErr;

      await supabase
        .from('conversation_tags')
        .delete()
        .eq('conversation_id', conversation.id)
        .eq('tag', 'escalated');

      await supabase
        .from('conversations')
        .update({
          ai_paused: false,
          escalated_to_human: false,
          escalation_reason: null,
          status: 'open',
          priority: 'medium',
        })
        .eq('id', conversation.id);

      setAiPaused(false);
      await loadMessages(conversation.id);
      loadAllConversations();
      toast.success('Conversation cleared');
    } catch (err) {
      console.error('Failed to clear conversation:', err);
      toast.error('Failed to clear conversation');
    } finally {
      setIsClearing(false);
    }
  };

  useEffect(() => {
    setAiPaused(Boolean(conversation.ai_paused));
  }, [conversation.id, conversation.ai_paused]);

  const handleToggleAi = async () => {
    const nextPaused = !aiPaused;
    setIsTogglingAi(true);
    try {
      const updatePayload: Record<string, any> = { ai_paused: nextPaused };
      if (!nextPaused) {
        updatePayload.escalated_to_human = false;
        updatePayload.escalation_reason = null;
      }
      const { error } = await supabase
        .from('conversations')
        .update(updatePayload)
        .eq('id', conversation.id);
      if (error) throw error;
      setAiPaused(nextPaused);
      toast.success(nextPaused ? 'AI paused for this chat' : 'AI resumed for this chat');
    } catch (err) {
      console.error('Failed to toggle AI:', err);
      toast.error('Failed to update AI status');
    } finally {
      setIsTogglingAi(false);
    }
  };

  return (
    <div className="border-b border-gray-200 bg-white">
      {/* Always visible header */}
      <div className="p-3 md:p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          {/* Mobile back button */}
          {onBackToList && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onBackToList}
              className="h-9 w-9 p-0 flex-shrink-0 md:hidden text-gray-500 hover:text-gray-700"
              aria-label="Back to conversations"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-gray-900 truncate">
                {conversation.subject || 'Support Conversation'}
              </h2>
              {conversation.has_drop_issue && (
                <Badge className="bg-red-600 hover:bg-red-700 text-white text-[11px] h-5 px-2 font-bold shadow-xs shrink-0">
                  Drop Issue
                </Badge>
              )}
              {conversation.escalated_to_human && (
                <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[11px] h-5 px-2 font-bold shadow-xs shrink-0">
                  AI Escalated
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-xs text-gray-500">Member ID: {conversation.user_id.substring(0, 8)}...</span>
              <span className="text-gray-300">•</span>
              <ConnectionStatus userId={conversation.user_id} conversationId={conversation.id} />
            </div>
          </div>
        </div>
        
        <div className="flex items-center gap-2 flex-shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleToggleAi}
            disabled={disabled || isTogglingAi}
            className={`h-9 gap-1.5 ${
              aiPaused
                ? 'border-amber-200 text-amber-700 hover:bg-amber-50'
                : 'border-indigo-200 text-indigo-700 hover:bg-indigo-50'
            }`}
            title={aiPaused ? 'AI is paused — click to resume' : 'AI is active — click to pause'}
          >
            {aiPaused ? <BotOff className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
            <span className="hidden sm:inline">{aiPaused ? 'Resume AI' : 'Pause AI'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleClearConversation}
            disabled={disabled || isClearing}
            className="h-9 gap-1.5 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
            title="Clear all messages in this conversation"
          >
            <Trash2 className="h-4 w-4" />
            <span className="hidden sm:inline">{isClearing ? 'Clearing...' : 'Clear'}</span>
          </Button>
          {conversation.status !== 'resolved' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onStatusChange('resolved')}
              className="hidden sm:flex h-9 border-green-200 text-green-700 hover:bg-green-50 hover:text-green-800"
              disabled={disabled}
            >
              Mark Resolved
            </Button>
          )}
          
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsCollapsed(!isCollapsed)}
            className={`h-9 w-9 p-0 transition-colors ${!isCollapsed ? 'bg-gray-100' : ''}`}
            aria-label={isCollapsed ? 'Expand details' : 'Collapse details'}
          >
            {isCollapsed ? (
              <ChevronDown className="h-4 w-4 text-gray-500" />
            ) : (
              <ChevronUp className="h-4 w-4 text-gray-500" />
            )}
          </Button>
        </div>
      </div>

      {/* Escalation reason banner */}
      {conversation.escalated_to_human && conversation.escalation_reason && (
        <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <span className="font-semibold shrink-0">AI Escalation Reason:</span>
          <span className="truncate">{conversation.escalation_reason}</span>
        </div>
      )}

      {/* Collapsible content */}
      {!isCollapsed && (
        <div className="px-4 pb-4 space-y-4 border-t border-gray-100 pt-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Status */}
            <div>
              <label className="text-xs font-medium text-gray-700 mb-1 block">Status</label>
              <Select
                value={conversation.status}
                onValueChange={(value) => onStatusChange(value as ConversationStatus)}
                disabled={disabled}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="closed">Closed</SelectItem>
                  <SelectItem value="resolved">Resolved</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Priority */}
            <div>
              <label className="text-xs font-medium text-gray-700 mb-1 block">Priority</label>
              <PrioritySelector
                priority={conversation.priority}
                onPriorityChange={onPriorityChange}
                disabled={disabled}
              />
            </div>

            {/* Assignment */}
            <div>
              <label className="text-xs font-medium text-gray-700 mb-1 block">Assigned To</label>
              <ConversationAssignment
                conversationId={conversation.id}
                assignedTo={conversation.assigned_to}
                onAssignmentChange={onAssignmentChange}
                disabled={disabled}
              />
            </div>
          </div>

          {/* Tags */}
          <div>
            <label className="text-xs font-medium text-gray-700 mb-1 block">Tags</label>
            <ConversationTags
              tags={conversation.tags || []}
              onAddTag={onAddTag}
              onRemoveTag={onRemoveTag}
              disabled={disabled}
            />
          </div>
        </div>
      )}
    </div>
  );
};

