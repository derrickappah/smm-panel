import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { useUserRole } from '@/hooks/useUserRole';
import { toast } from 'sonner';
import type {
  Conversation,
  Ticket,
  Message,
  TypingIndicator,
  AdminNote,
  MessagePriority,
  AttachmentType,
  ConversationStatus,
  TicketStatus,
  TicketCategory,
  SupportContextState,
  SupportContextMethods,
} from '@/types/support';

interface SupportContextType extends SupportContextState, SupportContextMethods { }

const sanitizePlainText = (input?: string | null): string => {
  if (!input) return '';
  return input.replace(/<[^>]*>/g, '').trim();
};

// Fire-and-forget trigger for Anthropic AI auto-reply on user support messages
const triggerAiSupportReply = async (conversationId: string) => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await fetch('/api/support/ai-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ conversationId }),
    });
  } catch (err) {
    // Non-blocking: if AI reply fails, ticket remains Pending for human admins
    console.warn('AI support reply trigger failed:', err);
  }
};

const SupportContext = createContext<SupportContextType | undefined>(undefined);

export const useSupport = () => {
  const context = useContext(SupportContext);
  if (!context) {
    throw new Error('useSupport must be used within SupportProvider');
  }
  return context;
};

interface SupportProviderProps {
  children: React.ReactNode;
}

export const SupportProvider: React.FC<SupportProviderProps> = ({ children }) => {
  const { data: userRole, isLoading: isLoadingUserRole } = useUserRole();
  const isAdmin = userRole?.isAdmin || false;

  // State - Tickets
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [currentTicket, setCurrentTicket] = useState<Ticket | null>(null);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);
  const [isLoadingMoreTickets, setIsLoadingMoreTickets] = useState(false);
  const [hasMoreTickets, setHasMoreTickets] = useState(false);
  const ticketsOffsetRef = useRef(0);
  const TICKETS_PAGE_SIZE = 100;
  const currentTicketRef = useRef<Ticket | null>(null);

  // State - Messages (shared between tickets and conversations)
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingMoreMessages, setIsLoadingMoreMessages] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const oldestMessageIdRef = useRef<string | null>(null);
  const isAtBottomRef = useRef(true);

  // State - Conversations (legacy, kept for backward compatibility)
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConversation, setCurrentConversation] = useState<Conversation | null>(null);
  const [typingIndicators, setTypingIndicators] = useState<TypingIndicator[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(false);
  const [isLoadingMoreConversations, setIsLoadingMoreConversations] = useState(false);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const conversationsOffsetRef = useRef(0);
  const CONVERSATIONS_PAGE_SIZE = 100;
  const [unreadCount, setUnreadCount] = useState(0);
  const [isAdminOnline, setIsAdminOnline] = useState(false);
  const [isAiTyping, setIsAiTyping] = useState(false);

  // Refs for real-time subscriptions
  const conversationsChannelRef = useRef<any>(null);
  const ticketsChannelRef = useRef<any>(null);
  const messagesChannelRef = useRef<any>(null);
  const typingChannelRef = useRef<any>(null);
  const notificationsChannelRef = useRef<any>(null);
  const typingTimeoutsRef = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const lastTypingWriteRef = useRef<Map<string, number>>(new Map());
  const currentConversationRef = useRef<Conversation | null>(null);
  const presenceHeartbeatRef = useRef<NodeJS.Timeout | null>(null);
  const globalPresenceHeartbeatRef = useRef<NodeJS.Timeout | null>(null);
  const inFlightConversationRef = useRef<Promise<Conversation | null> | null>(null);
  const messagesRef = useRef<Message[]>([]);
  const conversationsRef = useRef<Conversation[]>([]);
  const loadedTargetIdRef = useRef<string | null>(null);
  const ticketsRef = useRef<Ticket[]>([]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    ticketsRef.current = tickets;
  }, [tickets]);

  // Load user's conversations (should only be 0 or 1 conversation)
  const loadConversations = useCallback(async () => {
    if (isAdmin) return; // Admins use loadAllConversations
    if (!userRole?.userId) return; // Don't query if user ID is not available

    setIsLoadingConversations(true);
    try {
      const { data, error } = await supabase
        .from('conversations')
        .select('id, user_id, status, subject, assigned_to, priority, created_at, updated_at, last_message_at')
        .eq('user_id', userRole.userId)
        .maybeSingle(); // Use maybeSingle since there should only be one conversation

      if (error) throw error;
      const conversation = data || null;
      setConversations(conversation ? [conversation] : []);
    } catch (error: any) {
      console.error('Error loading conversations:', error);
      toast.error('Failed to load conversations');
    } finally {
      setIsLoadingConversations(false);
    }
  }, [isAdmin, userRole?.userId]);

  // Load all conversations (admin only) with pagination
  const loadAllConversations = useCallback(async (reset: boolean = true) => {
    if (!isAdmin) return;

    if (reset) {
      setIsLoadingConversations(true);
      conversationsOffsetRef.current = 0;
    } else {
      setIsLoadingMoreConversations(true);
    }

    try {
      // Verify authentication before making queries
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session) {
        console.warn('Admin not authenticated, cannot load conversations');
        return;
      }

      const offset = reset ? 0 : conversationsOffsetRef.current;
      const limit = CONVERSATIONS_PAGE_SIZE;

      // Load conversations with pagination
      const selectOptions = offset === 0 ? { count: 'exact' } : undefined;
      const { data, error, count } = await supabase
        .from('conversations')
        .select('*', selectOptions)
        .order('last_message_at', { ascending: false })
        .range(offset, offset + limit - 1);

      // Handle RLS permission errors
      if (error) {
        if (error.code === '42501' || error.code === 'PGRST301') {
          console.error('Permission denied: Admin access required or is_admin() function not working');
          throw new Error('Permission denied: Admin access required');
        }
        throw error;
      }

      // Check if there are more conversations to load
      const totalLoaded = offset + (data?.length || 0);
      setHasMoreConversations(count !== null && count !== undefined ? totalLoaded < count : (data?.length || 0) === limit);

      if (!data || data.length === 0) {
        if (reset) {
          setConversations([]);
        }
        return;
      }

      // Get user profiles separately since foreign keys reference auth.users, not profiles
      const userIds = Array.from(new Set([
        ...data.map(c => c.user_id),
        ...data.map(c => c.assigned_to).filter(Boolean)
      ]));

      let profilesMap: Record<string, any> = {};
      let unreadCountMap: Record<string, number> = {};
      let unreadLatestMap: Record<string, string> = {};
      let lastMessageMap: Record<string, any> = {};
      let dropIssueMap: Record<string, boolean> = {};

      const conversationIds = data.map(c => c.id);
      const [profilesRes, recentMessagesRes] = await Promise.all([
        userIds.length > 0
          ? supabase.from('profiles').select('id, name, email').in('id', userIds)
          : Promise.resolve({ data: null }),
        userRole?.userId && conversationIds.length > 0
          ? supabase.from('messages').select('id, conversation_id, sender_id, sender_role, content, is_drop_issue, read_at, created_at').in('conversation_id', conversationIds).order('created_at', { ascending: false })
          : Promise.resolve({ data: null })
      ]);

      if (profilesRes.data) {
        profilesMap = profilesRes.data.reduce((acc: Record<string, any>, p: any) => {
          acc[p.id] = p;
          return acc;
        }, {});
      }

      if (userRole?.userId && recentMessagesRes.data) {
        (recentMessagesRes.data || []).forEach((msg: any) => {
          if (!lastMessageMap[msg.conversation_id]) {
            lastMessageMap[msg.conversation_id] = msg;
          }
          if (msg.is_drop_issue) {
            dropIssueMap[msg.conversation_id] = true;
          }
          if (!msg.read_at && msg.sender_role === 'user' && !msg.is_ai_generated) {
            unreadCountMap[msg.conversation_id] = (unreadCountMap[msg.conversation_id] || 0) + 1;
            if (!unreadLatestMap[msg.conversation_id]) {
              unreadLatestMap[msg.conversation_id] = msg.created_at;
            }
          }
        });
      }

      // Combine conversations with profiles and unread counts
      const conversationsWithUnread = data.map((conv) => {
        const lastMsg = lastMessageMap[conv.id] || null;
        const hasDrop = conv.category === 'drop_issue' || dropIssueMap[conv.id] === true || (Array.isArray(conv.tags) && conv.tags.includes('Drop Issue'));
        return {
          ...conv,
          has_drop_issue: hasDrop,
          unread_count: unreadCountMap[conv.id] || 0,
          unread_latest_at: unreadLatestMap[conv.id] || null,
          last_message: lastMsg,
          last_sender_role: lastMsg?.sender_role || null,
          user: profilesMap[conv.user_id] || null,
          assigned_admin: conv.assigned_to ? (profilesMap[conv.assigned_to] || null) : null,
        };
      });

      // Sort conversations: unread first (by most recent unread), then read (by last_message_at)
      conversationsWithUnread.sort((a, b) => {
        // First priority: conversations with unread messages come first
        if (a.unread_count > 0 && b.unread_count === 0) return -1;
        if (a.unread_count === 0 && b.unread_count > 0) return 1;

        // If both have unread, sort by most recent unread message timestamp
        if (a.unread_count > 0 && b.unread_count > 0) {
          const aLatest = a.unread_latest_at || a.last_message_at;
          const bLatest = b.unread_latest_at || b.last_message_at;
          return new Date(bLatest).getTime() - new Date(aLatest).getTime();
        }

        // If neither has unread, sort by last_message_at
        return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
      });

      // If reset, replace conversations, otherwise append
      if (reset) {
        setConversations(conversationsWithUnread);
        conversationsOffsetRef.current = conversationsWithUnread.length;
      } else {
        setConversations((prev) => [...prev, ...conversationsWithUnread]);
        conversationsOffsetRef.current += conversationsWithUnread.length;
      }
    } catch (error: any) {
      console.error('Error loading all conversations:', error);
      toast.error('Failed to load conversations');
    } finally {
      setIsLoadingConversations(false);
      setIsLoadingMoreConversations(false);
    }
  }, [isAdmin, userRole?.userId]);

  // Load more conversations (pagination)
  const loadMoreConversations = useCallback(async () => {
    if (!isAdmin || isLoadingMoreConversations || !hasMoreConversations) return;
    await loadAllConversations(false);
  }, [isAdmin, isLoadingMoreConversations, hasMoreConversations, loadAllConversations]);

  // Get or create conversation (each user has exactly one conversation)
  const getOrCreateConversation = useCallback(async (): Promise<Conversation | null> => {
    console.log('getOrCreateConversation called', { isAdmin, userId: userRole?.userId });
    if (!userRole?.userId) {
      console.log('No user ID available, skipping conversation creation');
      return null; // Don't create if user ID is not available
    }

    if (currentConversationRef.current && currentConversationRef.current.user_id === userRole.userId) {
      return currentConversationRef.current;
    }

    if (inFlightConversationRef.current) {
      return inFlightConversationRef.current;
    }

    const executeGetOrCreate = async (): Promise<Conversation | null> => {
    try {
      // Verify authentication before making queries
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session) {
        console.warn('User not authenticated, cannot get/create conversation', authError);
        return null;
      }

      // Verify that userRole.userId matches the authenticated user
      if (session.user.id !== userRole.userId) {
        console.warn('User ID mismatch, cannot get/create conversation', { sessionUserId: session.user.id, userRoleUserId: userRole.userId });
        return null;
      }

      console.log('Authentication verified, proceeding with conversation get/create');

      // Get the user's single conversation (should only be 0 or 1)
      const { data: existing, error: existingError } = await supabase
        .from('conversations')
        .select('id, user_id, status, subject, assigned_to, priority, created_at, updated_at, last_message_at')
        .eq('user_id', userRole.userId)
        .maybeSingle();

      console.log('Existing conversation query result:', { existing, error: existingError });

      // Handle RLS permission errors
      if (existingError) {
        if (existingError.code === '42501' || existingError.code === 'PGRST301') {
          console.error('Permission denied: User may not be authenticated correctly', existingError);
          return null;
        }
        // For other errors, continue to try creating
        console.warn('Error fetching existing conversation, will try to create:', existingError);
      }

      if (existing && !existingError) {
        console.log('Found existing conversation:', existing.id);
        // Add to conversations list if not already there
        setConversations((prev) => {
          if (prev.some(c => c.id === existing.id)) {
            return prev;
          }
          return [existing, ...prev];
        });
        setCurrentConversation(existing);
        currentConversationRef.current = existing;
        if (loadedTargetIdRef.current !== existing.id || messagesRef.current.length === 0) {
          loadMessages(existing.id);
        }
        markMessagesAsRead(existing.id);
        return existing;
      }

      console.log('No existing conversation found, creating new one...');

      // Fetch user's name from profiles to use as subject
      const { data: profile } = await supabase
        .from('profiles')
        .select('name')
        .eq('id', userRole.userId)
        .single();

      const subject = profile?.name || 'Support Conversation';

      // If no conversation exists, create one
      const { data: newConv, error: createError } = await supabase
        .from('conversations')
        .insert({
          user_id: userRole.userId,
          status: 'open',
          subject: subject,
        })
        .select()
        .single();

      console.log('Create conversation result:', { newConv, createError });

      if (newConv && !createError) {
        setConversations((prev) => [newConv, ...prev]);
        setCurrentConversation(newConv);
        currentConversationRef.current = newConv;
        loadMessages(newConv.id);
        markMessagesAsRead(newConv.id);
        return newConv;
      }

      // If we get a unique constraint violation, it means another request created it
      // In that case, fetch the existing conversation
      if (createError) {
        console.log('Create error occurred:', createError);
        if (createError.code === '23505' || createError.message?.includes('unique constraint') || createError.message?.includes('duplicate key')) {
          console.log('Unique constraint violation, fetching existing conversation...');
          // Race condition: conversation was created by another request, fetch it
          const { data: raceConv, error: raceError } = await supabase
            .from('conversations')
            .select('id, user_id, status, subject, assigned_to, priority, created_at, updated_at, last_message_at')
            .eq('user_id', userRole.userId)
            .maybeSingle();

          console.log('Race condition fetch result:', { raceConv, raceError });
          if (raceConv && !raceError) {
            // Add to conversations list if not already there
            setConversations((prev) => {
              if (prev.some(c => c.id === raceConv.id)) {
                return prev;
              }
              return [raceConv, ...prev];
            });
            setCurrentConversation(raceConv);
            currentConversationRef.current = raceConv;
            if (loadedTargetIdRef.current !== raceConv.id || messagesRef.current.length === 0) {
              loadMessages(raceConv.id);
            }
            markMessagesAsRead(raceConv.id);
            return raceConv;
          }
          console.error('Failed to fetch conversation after race condition:', raceError);
          return null;
        }
        // Handle RLS permission errors
        if (createError.code === '42501' || createError.code === 'PGRST301') {
          console.error('Permission denied when creating conversation', createError);
          return null;
        }
        console.error('Unexpected error creating conversation:', createError);
        throw createError;
      }

      if (!newConv) {
        console.error('Conversation creation succeeded but no data returned');
        return null;
      }

      console.log('Successfully created conversation:', newConv.id);
      // Add new conversation to list
      setConversations((prev) => {
        if (prev.some(c => c.id === newConv.id)) {
          return prev;
        }
        return [newConv, ...prev];
      });

      return newConv;
    } catch (error: any) {
      console.error('Error getting/creating conversation:', error);
      // Don't show error toast for unique constraint violations (race condition)
      if (error.code !== '23505' && !error.message?.includes('unique constraint') && !error.message?.includes('duplicate key')) {
        toast.error('Failed to create conversation');
      }
      return null;
    }
  };

  const task = executeGetOrCreate().finally(() => {
    inFlightConversationRef.current = null;
  });

  inFlightConversationRef.current = task;
  return task;
}, [isAdmin, userRole?.userId]);

  // Load messages for a conversation or ticket
  const loadMessages = useCallback(async (ticketIdOrConversationId: string, isTicket: boolean = false) => {
    // Only show full loading spinner if we don't have messages for this target yet
    if (loadedTargetIdRef.current !== ticketIdOrConversationId || messagesRef.current.length === 0) {
      setIsLoadingMessages(true);
    }
    setHasMoreMessages(false);
    oldestMessageIdRef.current = null;

    try {
      let query = supabase
        .from('messages')
        .select('id, conversation_id, ticket_id, sender_id, sender_role, content, attachment_url, attachment_type, read_at, created_at, is_drop_issue, is_ai_generated')
        .order('created_at', { ascending: false })
        .limit(51);

      if (isTicket) {
        query = query.eq('ticket_id', ticketIdOrConversationId);
      } else {
        query = query.eq('conversation_id', ticketIdOrConversationId);
      }

      const { data, error } = await query;

      if (error) throw error;

      const rawMessages = data || [];
      const hasMore = rawMessages.length > 50;
      const messagesData = rawMessages.slice(0, 50).reverse(); // Reverse to show oldest first
      setMessages(messagesData);
      loadedTargetIdRef.current = ticketIdOrConversationId;

      if (messagesData.length > 0) {
        oldestMessageIdRef.current = messagesData[0].id;
      }
      setHasMoreMessages(hasMore);
    } catch (error: any) {
      console.error('Error loading messages:', error);
      toast.error('Failed to load messages');
    } finally {
      setIsLoadingMessages(false);
    }
  }, []);

  // Load more (older) messages (works with both tickets and conversations)
  const loadMoreMessages = useCallback(async () => {
    if ((!currentTicket && !currentConversation) || !oldestMessageIdRef.current || isLoadingMoreMessages) return;

    setIsLoadingMoreMessages(true);
    try {
      const oldestMessage = messages.find((m) => m.id === oldestMessageIdRef.current);
      if (!oldestMessage) return;

      let query = supabase
        .from('messages')
        .select('id, conversation_id, ticket_id, sender_id, sender_role, content, attachment_url, attachment_type, read_at, created_at, is_drop_issue, is_ai_generated')
        .lt('created_at', oldestMessage.created_at)
        .order('created_at', { ascending: false })
        .limit(51);

      if (currentTicket) {
        query = query.eq('ticket_id', currentTicket.id);
      } else if (currentConversation) {
        query = query.eq('conversation_id', currentConversation.id);
      } else {
        return;
      }

      const { data, error } = await query;

      if (error) throw error;

      const rawMessages = data || [];
      const hasMore = rawMessages.length > 50;
      const newMessages = rawMessages.slice(0, 50).reverse();
      if (newMessages.length > 0) {
        setMessages((prev) => [...newMessages, ...prev]);
        oldestMessageIdRef.current = newMessages[0].id;
        setHasMoreMessages(hasMore);
      } else {
        setHasMoreMessages(false);
      }
    } catch (error: any) {
      console.error('Error loading more messages:', error);
      toast.error('Failed to load more messages');
    } finally {
      setIsLoadingMoreMessages(false);
    }
  }, [currentTicket, currentConversation, messages, isLoadingMoreMessages]);

  // Mark messages as read (for both tickets and conversations) - MUST be defined before sendTicketMessage
  const markMessagesAsRead = useCallback(async (ticketIdOrConversationId: string, isTicket: boolean = false) => {
    try {
      // Skip DB call if we already know there are no unread messages from the other party
      const hasUnreadInLoaded = messagesRef.current.some(
        (m) =>
          (isTicket ? m.ticket_id === ticketIdOrConversationId : m.conversation_id === ticketIdOrConversationId) &&
          !m.read_at &&
          m.sender_id !== userRole?.userId
      );
      const targetItem = isTicket
        ? ticketsRef.current.find((t) => t.id === ticketIdOrConversationId)
        : conversationsRef.current.find((c) => c.id === ticketIdOrConversationId);
      const hasUnreadCount = (targetItem?.unread_count ?? 0) > 0;

      // Only skip when the list item is known and reports 0 unread (and no unread in loaded messages)
      if (targetItem && !hasUnreadCount && !hasUnreadInLoaded) {
        return;
      }

      if (isTicket) {
        // For tickets, mark messages directly
        const { error } = await supabase
          .from('messages')
          .update({ read_at: new Date().toISOString() })
          .eq('ticket_id', ticketIdOrConversationId)
          .is('read_at', null)
          .neq('sender_id', userRole?.userId || '');

        if (error) throw error;

        // Update local messages
        setMessages((prev) =>
          prev.map((msg) =>
            msg.ticket_id === ticketIdOrConversationId && !msg.read_at && msg.sender_id !== userRole?.userId
              ? { ...msg, read_at: new Date().toISOString() }
              : msg
          )
        );

        // Update unread count for the ticket in the list
        setTickets((prev) =>
          prev.map((t) =>
            t.id === ticketIdOrConversationId ? { ...t, unread_count: 0 } : t
          )
        );
      } else {
        // Use the SECURITY DEFINER function for conversations
        const { error } = await supabase.rpc('mark_conversation_messages_read', {
          p_conversation_id: ticketIdOrConversationId,
        });

        if (error) throw error;

        // Update local messages
        setMessages((prev) =>
          prev.map((msg) =>
            msg.conversation_id === ticketIdOrConversationId && !msg.read_at && msg.sender_id !== userRole?.userId
              ? { ...msg, read_at: new Date().toISOString() }
              : msg
          )
        );

        queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });
        // Update unread count for the conversation in the list
        setConversations((prev) =>
          prev.map((c) =>
            c.id === ticketIdOrConversationId ? { ...c, unread_count: 0 } : c
          )
        );
      }
    } catch (error: any) {
      console.error('Error marking messages as read:', error);
    }
  }, [userRole?.userId]);

  // Send message to ticket (with status validation) - MUST be defined before sendMessage
  const sendTicketMessage = useCallback(async (
    content: string,
    attachmentUrl?: string,
    attachmentType?: AttachmentType
  ) => {
    if (!currentTicket) {
      toast.error('No ticket selected');
      return;
    }
    if (!userRole?.userId) {
      toast.error('User not authenticated');
      return;
    }

    // Check if user can send message (status must be 'Replied')
    // REMOVED: Fluid chat shouldn't be restricted
    /*
    if (!isAdmin && currentTicket.status !== 'Replied') {
      toast.error('Please wait for admin reply before sending another message');
      return;
    }
    */

    // Check if ticket is closed
    if (currentTicket.status === 'Closed') {
      toast.error('This ticket is closed');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          ticket_id: currentTicket.id,
          sender_id: userRole.userId,
          sender_role: isAdmin ? 'admin' : 'user',
          content: sanitizePlainText(content),
          attachment_url: attachmentUrl || null,
          attachment_type: attachmentType || null,
        })
        .select()
        .single();

      if (error) throw error;

      // Add message to local state
      setMessages((prev) => {
        if (prev.some(m => m.id === data.id)) {
          return prev;
        }
        return [...prev, data];
      });

      // Update ticket in list (status will be updated by trigger)
      setTickets((prev) =>
        prev.map((t) =>
          t.id === currentTicket.id
            ? { ...t, last_message_at: new Date().toISOString() }
            : t
        )
      );

      // Reload ticket to get updated status
      const { data: updatedTicket } = await supabase
        .from('tickets')
        .select('id, user_id, category, subcategory, order_id, status, created_at, updated_at, last_message_at')
        .eq('id', currentTicket.id)
        .single();

      if (updatedTicket) {
        setCurrentTicket(updatedTicket);
        currentTicketRef.current = updatedTicket;
        setTickets((prev) =>
          prev.map((t) => (t.id === updatedTicket.id ? updatedTicket : t))
        );
      }

      // Mark as read immediately
      await markMessagesAsRead(currentTicket.id, true);

      // Trigger AI auto-reply in the background for non-admin user messages
      if (!isAdmin && !currentTicket.ai_paused) {
        triggerAiSupportReply(currentTicket.id);
      }
    } catch (error: any) {
      console.error('Error sending ticket message:', error);
      toast.error('Failed to send message. Please try again.');
    }
  }, [currentTicket, userRole?.userId, isAdmin, markMessagesAsRead]);

  // Send message (works with both tickets and conversations)
  const sendMessage = useCallback(async (
    content: string,
    attachmentUrl?: string,
    attachmentType?: AttachmentType,
    isDropIssue?: boolean
  ) => {
    // Prioritize ticket over conversation
    if (currentTicket) {
      await sendTicketMessage(content, attachmentUrl, attachmentType);
      return;
    }

    let targetConv = currentConversation || currentConversationRef.current;
    if (!targetConv) {
      targetConv = await getOrCreateConversation();
    }

    if (!targetConv) {
      toast.error('No ticket or conversation selected');
      return;
    }
    if (!userRole?.userId) {
      toast.error('User not authenticated');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({
          conversation_id: targetConv.id,
          sender_id: userRole.userId,
          sender_role: isAdmin ? 'admin' : 'user',
          content: sanitizePlainText(content),
          attachment_url: attachmentUrl || null,
          attachment_type: attachmentType || null,
          is_drop_issue: isDropIssue || false,
        })
        .select()
        .single();

      if (error) throw error;

      // If it's a drop issue, update the conversation's category to drop_issue as well
      if (isDropIssue) {
        supabase
          .from('conversations')
          .update({ category: 'drop_issue' })
          .eq('id', targetConv.id)
          .then(() => {})
          .catch((err) => console.warn('Could not update conversation category:', err));
      }

      // Add message to local state (check for duplicates)
      setMessages((prev) => {
        if (prev.some(m => m.id === data.id)) {
          return prev; // Already exists (from real-time subscription)
        }
        return [...prev, data];
      });

      // Update conversation in list
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetConv.id
            ? {
                ...conv,
                last_message_at: new Date().toISOString(),
                last_message: data,
                last_sender_role: data.sender_role,
                has_drop_issue: isDropIssue || conv.has_drop_issue,
              }
            : conv
        )
      );

      // Mark as read immediately
      await markMessagesAsRead(targetConv.id, false);
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });

      // Trigger AI auto-reply in the background for non-admin live chat messages
      // (server checks if a human admin is actively replying or has gone offline)
      if (!isAdmin) {
        let finished = false;
        const typingDelay = setTimeout(() => {
          if (!finished) setIsAiTyping(true);
        }, 900);
        triggerAiSupportReply(targetConv.id).finally(() => {
          finished = true;
          clearTimeout(typingDelay);
          setIsAiTyping(false);
        });
      }
    } catch (error: any) {
      console.error('Error sending message:', error);
      toast.error('Failed to send message');
    }
  }, [currentTicket, currentConversation, userRole?.userId, isAdmin, sendTicketMessage, markMessagesAsRead, getOrCreateConversation]);

  // Edit message
  const editMessage = useCallback(async (messageId: string, newContent: string) => {
    if (!userRole?.userId) {
      toast.error('User not authenticated');
      return;
    }
    try {
      // Build query - admins can edit any message, users can only edit their own
      let query = supabase
        .from('messages')
        .update({ content: sanitizePlainText(newContent) })
        .eq('id', messageId);

      // Only restrict to own messages if not admin
      if (!isAdmin) {
        query = query.eq('sender_id', userRole.userId);
      }

      const { error } = await query;

      if (error) throw error;

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === messageId ? { ...msg, content: newContent.trim() } : msg
        )
      );
    } catch (error: any) {
      console.error('Error editing message:', error);
      toast.error('Failed to edit message');
    }
  }, [userRole?.userId, isAdmin]);

  // Delete message
  // Admins: hard delete (message vanishes completely)
  // Regular users: soft delete (message shows "[Message deleted]")
  const deleteMessage = useCallback(async (messageId: string) => {
    if (!userRole?.userId) {
      toast.error('User not authenticated');
      return;
    }
    try {
      if (isAdmin) {
        // Admin hard delete - completely remove the message
        let query = supabase
          .from('messages')
          .delete()
          .eq('id', messageId);

        const { error } = await query;

        if (error) throw error;

        // Remove message from state
        setMessages((prev) => prev.filter((msg) => msg.id !== messageId));
      } else {
        // Regular user soft delete - mark as deleted
        let query = supabase
          .from('messages')
          .update({ content: '[Message deleted]' })
          .eq('id', messageId)
          .eq('sender_id', userRole.userId);

        const { error } = await query;

        if (error) throw error;

        // Update message in state to show deleted
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === messageId ? { ...msg, content: '[Message deleted]' } : msg
          )
        );
      }
    } catch (error: any) {
      console.error('Error deleting message:', error);
      toast.error('Failed to delete message');
    }
  }, [userRole?.userId, isAdmin]);

  // Select conversation and load messages (defined after loadMessages and markMessagesAsRead)
  const selectConversation = useCallback(async (conversationId: string, convObj?: Conversation) => {
    let conversation = convObj || conversationsRef.current.find((c) => c.id === conversationId);
    if (!conversation) {
      const { data, error } = await supabase
        .from('conversations')
        .select('id, user_id, status, subject, assigned_to, priority, created_at, updated_at, last_message_at')
        .eq('id', conversationId)
        .maybeSingle();
      if (data && !error) {
        conversation = data;
        setConversations((prev) => prev.some(c => c.id === data.id) ? prev : [data, ...prev]);
      }
    }
    if (conversation) {
      const isAlreadyCurrent = currentConversationRef.current?.id === conversation.id;
      setCurrentConversation(conversation);
      currentConversationRef.current = conversation;
      if (!isAlreadyCurrent || messagesRef.current.length === 0) {
        await loadMessages(conversation.id);
      }
      await markMessagesAsRead(conversation.id);
    }
  }, [loadMessages, markMessagesAsRead]);

  // Set typing indicator
  const setTyping = useCallback(async (conversationId: string, isTyping: boolean) => {
    if (!conversationId || !userRole?.userId) return;

    try {
      // Clear existing timeout
      const existingTimeout = typingTimeoutsRef.current.get(conversationId);
      if (existingTimeout) {
        clearTimeout(existingTimeout);
        typingTimeoutsRef.current.delete(conversationId);
      }

      if (isTyping) {
        const now = Date.now();
        const lastWrite = lastTypingWriteRef.current.get(conversationId) || 0;
        // Only write to DB if 4 seconds have passed since last write to avoid keystroke storms
        if (now - lastWrite >= 4000) {
          lastTypingWriteRef.current.set(conversationId, now);
          const { error } = await supabase
            .from('typing_indicators')
            .upsert(
              {
                conversation_id: conversationId,
                user_id: userRole.userId,
                is_typing: true,
              },
              { onConflict: 'conversation_id,user_id' }
            );
          if (error) throw error;
        }

        // Set timeout to clear typing after 3.5 seconds of inactivity
        const timeout = setTimeout(async () => {
          await setTyping(conversationId, false);
        }, 3500);
        typingTimeoutsRef.current.set(conversationId, timeout);
      } else {
        lastTypingWriteRef.current.delete(conversationId);
        const { error } = await supabase
          .from('typing_indicators')
          .upsert(
            {
              conversation_id: conversationId,
              user_id: userRole.userId,
              is_typing: false,
            },
            { onConflict: 'conversation_id,user_id' }
          );
        if (error) throw error;
      }
    } catch (error: any) {
      console.error('Error setting typing indicator:', error);
    }
  }, [userRole?.userId]);

  // Update conversation status
  const updateConversationStatus = useCallback(async (conversationId: string, status: ConversationStatus) => {
    try {
      const { error } = await supabase
        .from('conversations')
        .update({ status })
        .eq('id', conversationId);

      if (error) {
        console.error('Error updating conversation status:', error);
        // Provide more specific error messages
        if (error.code === '42501' || error.message?.includes('permission denied') || error.message?.includes('policy')) {
          toast.error('You do not have permission to update this conversation');
        } else {
          toast.error('Failed to update conversation status. Please try again.');
        }
        throw error;
      }

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId ? { ...conv, status } : conv
        )
      );

      queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });
      if (currentConversation?.id === conversationId) {
        setCurrentConversation((prev) => {
          const updated = prev ? { ...prev, status } : null;
          currentConversationRef.current = updated;
          return updated;
        });
      }
    } catch (error: any) {
      // Error already handled above, just log for debugging
      console.error('Error updating conversation status:', error);
    }
  }, [currentConversation]);

  // Close conversation
  const closeConversation = useCallback(async (conversationId: string) => {
    await updateConversationStatus(conversationId, 'closed');
  }, [updateConversationStatus]);

  // Assign conversation (admin only)
  const assignConversation = useCallback(async (conversationId: string, adminId: string) => {
    if (!isAdmin) return;
    try {
      const { error } = await supabase
        .from('conversations')
        .update({ assigned_to: adminId })
        .eq('id', conversationId);

      if (error) throw error;

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId ? { ...conv, assigned_to: adminId } : conv
        )
      );
    } catch (error: any) {
      console.error('Error assigning conversation:', error);
      toast.error('Failed to assign conversation');
    }
  }, [isAdmin]);

  // Set priority (admin only)
  const setPriority = useCallback(async (conversationId: string, priority: MessagePriority) => {
    if (!isAdmin) return;
    try {
      const { error } = await supabase
        .from('conversations')
        .update({ priority })
        .eq('id', conversationId);

      if (error) throw error;

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId ? { ...conv, priority } : conv
        )
      );
    } catch (error: any) {
      console.error('Error setting priority:', error);
      toast.error('Failed to set priority');
    }
  }, [isAdmin]);

  // Add tag (admin only)
  const addTag = useCallback(async (conversationId: string, tag: string) => {
    if (!isAdmin) return;
    try {
      const { error } = await supabase
        .from('conversation_tags')
        .insert({
          conversation_id: conversationId,
          tag: tag.trim(),
        });

      if (error) throw error;

      // Refresh conversation to get updated tags
      await loadAllConversations();
    } catch (error: any) {
      console.error('Error adding tag:', error);
      toast.error('Failed to add tag');
    }
  }, [isAdmin, loadAllConversations]);

  // Remove tag (admin only)
  const removeTag = useCallback(async (conversationId: string, tag: string) => {
    if (!isAdmin) return;
    try {
      const { error } = await supabase
        .from('conversation_tags')
        .delete()
        .eq('conversation_id', conversationId)
        .eq('tag', tag);

      if (error) throw error;

      // Refresh conversation to get updated tags
      await loadAllConversations();
    } catch (error: any) {
      console.error('Error removing tag:', error);
      toast.error('Failed to remove tag');
    }
  }, [isAdmin, loadAllConversations]);

  // Add admin note (admin only)
  const addAdminNote = useCallback(async (conversationId: string, note: string) => {
    if (!isAdmin || !userRole?.userId) return;
    try {
      const { error } = await supabase
        .from('admin_notes')
        .insert({
          conversation_id: conversationId,
          admin_id: userRole.userId,
          note: note.trim(),
        });

      if (error) throw error;
      toast.success('Note added');
    } catch (error: any) {
      console.error('Error adding admin note:', error);
      toast.error('Failed to add note');
    }
  }, [isAdmin, userRole?.userId]);

  // Get admin notes (admin only)
  const getAdminNotes = useCallback(async (conversationId: string): Promise<AdminNote[]> => {
    if (!isAdmin) return [];
    try {
      const { data, error } = await supabase
        .from('admin_notes')
        .select('id, conversation_id, admin_id, note, created_at, updated_at')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error: any) {
      console.error('Error getting admin notes:', error);
      return [];
    }
  }, [isAdmin]);

  // Get unread count (admin only)
  const getUnreadCount = useCallback(async (): Promise<number> => {
    if (!isAdmin || !userRole?.userId) return 0;
    try {
      const { count, error } = await supabase
        .from('messages')
        .select('*', { count: 'exact', head: true })
        .is('read_at', null)
        .neq('sender_id', userRole.userId)
        .eq('sender_role', 'user')
        .eq('is_ai_generated', false);

      if (error) throw error;
      return count || 0;
    } catch (error: any) {
      console.error('Error getting unread count:', error);
      return 0;
    }
  }, [isAdmin, userRole?.userId]);

  // ========== TICKET METHODS ==========

  // Load user's tickets
  const loadTickets = useCallback(async () => {
    if (isAdmin) return; // Admins use loadAllTickets
    if (!userRole?.userId) return;

    setIsLoadingTickets(true);
    try {
      const { data, error } = await supabase
        .from('tickets')
        .select('id, user_id, category, subcategory, order_id, status, created_at, updated_at, last_message_at')
        .eq('user_id', userRole.userId)
        .order('last_message_at', { ascending: false });

      if (error) throw error;
      setTickets(data || []);
    } catch (error: any) {
      console.error('Error loading tickets:', error);
      toast.error('Failed to load tickets');
    } finally {
      setIsLoadingTickets(false);
    }
  }, [isAdmin, userRole?.userId]);

  // Load all tickets (admin only) with pagination
  const loadAllTickets = useCallback(async (reset: boolean = true) => {
    if (!isAdmin) return;

    if (reset) {
      setIsLoadingTickets(true);
      ticketsOffsetRef.current = 0;
    } else {
      setIsLoadingMoreTickets(true);
    }

    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session) {
        console.warn('Admin not authenticated, cannot load tickets');
        return;
      }

      const offset = reset ? 0 : ticketsOffsetRef.current;
      const limit = TICKETS_PAGE_SIZE;

      const selectOptions = offset === 0 ? { count: 'exact' } : undefined;
      const { data, error, count } = await supabase
        .from('tickets')
        .select('*', selectOptions)
        .order('last_message_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        if (error.code === '42501' || error.code === 'PGRST301') {
          console.error('Permission denied: Admin access required');
          throw new Error('Permission denied: Admin access required');
        }
        throw error;
      }

      const totalLoaded = offset + (data?.length || 0);
      setHasMoreTickets(totalLoaded < (count || 0));

      if (!data || data.length === 0) {
        if (reset) {
          setTickets([]);
        }
        return;
      }

      // Get user profiles and unread message counts in parallel
      const userIds = Array.from(new Set(data.map(t => t.user_id)));
      const ticketIds = data.map(t => t.id);
      let profilesMap: Record<string, any> = {};
      let unreadCountMap: Record<string, number> = {};

      const [profilesRes, unreadRes] = await Promise.all([
        userIds.length > 0
          ? supabase.from('profiles').select('id, name, email').in('id', userIds)
          : Promise.resolve({ data: null }),
        ticketIds.length > 0 && userRole?.userId
          ? supabase.from('messages').select('ticket_id').in('ticket_id', ticketIds).is('read_at', null).neq('sender_id', userRole.userId)
          : Promise.resolve({ data: null })
      ]);

      if (profilesRes.data) {
        profilesMap = profilesRes.data.reduce((acc: Record<string, any>, p: any) => {
          acc[p.id] = p;
          return acc;
        }, {});
      }

      if (unreadRes.data) {
        unreadRes.data.forEach((msg: any) => {
          if (msg.ticket_id) {
            unreadCountMap[msg.ticket_id] = (unreadCountMap[msg.ticket_id] || 0) + 1;
          }
        });
      }

      const ticketsWithUsers = data.map((ticket) => ({
        ...ticket,
        user: profilesMap[ticket.user_id] || null,
        unread_count: unreadCountMap[ticket.id] || 0,
      }));

      // Sort: Pending first, then by last_message_at
      ticketsWithUsers.sort((a, b) => {
        if (a.status === 'Pending' && b.status !== 'Pending') return -1;
        if (a.status !== 'Pending' && b.status === 'Pending') return 1;
        return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
      });

      if (reset) {
        setTickets(ticketsWithUsers);
        ticketsOffsetRef.current = ticketsWithUsers.length;
      } else {
        setTickets((prev) => [...prev, ...ticketsWithUsers]);
        ticketsOffsetRef.current += ticketsWithUsers.length;
      }
    } catch (error: any) {
      console.error('Error loading all tickets:', error);
      toast.error('Failed to load tickets');
    } finally {
      setIsLoadingTickets(false);
      setIsLoadingMoreTickets(false);
    }
  }, [isAdmin, userRole?.userId]);

  // Load more tickets (pagination)
  const loadMoreTickets = useCallback(async () => {
    if (!isAdmin || isLoadingMoreTickets || !hasMoreTickets) return;
    await loadAllTickets(false);
  }, [isAdmin, isLoadingMoreTickets, hasMoreTickets, loadAllTickets]);

  // Create a new ticket
  const createTicket = useCallback(async (
    category: TicketCategory,
    orderId: string | null,
    message: string,
    subcategory?: string | null
  ): Promise<Ticket | null> => {
    if (!userRole?.userId) {
      toast.error('User not authenticated');
      return null;
    }

    // Validate order_id is required for order category
    if (category === 'order' && (!orderId || !orderId.trim())) {
      toast.error('Order ID is required for order-related tickets');
      return null;
    }

    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session) {
        toast.error('Not authenticated');
        return null;
      }

      // Create ticket
      const { data: ticket, error: ticketError } = await supabase
        .from('tickets')
        .insert({
          user_id: userRole.userId,
          category,
          subcategory: subcategory || null,
          order_id: sanitizePlainText(orderId) || null,
          status: 'Pending',
        })
        .select()
        .single();

      if (ticketError) throw ticketError;
      if (!ticket) {
        toast.error('Failed to create ticket');
        return null;
      }

      // Create first message
      const { error: messageError } = await supabase
        .from('messages')
        .insert({
          ticket_id: ticket.id,
          sender_id: userRole.userId,
          sender_role: 'user',
          content: sanitizePlainText(message),
        });

      if (messageError) {
        // Rollback: delete ticket if message creation fails
        await supabase.from('tickets').delete().eq('id', ticket.id);
        throw messageError;
      }

      // Add ticket to list
      setTickets((prev) => [ticket, ...prev]);

      toast.success('Ticket created successfully');
      // Trigger AI auto-reply in the background for the new ticket
      triggerAiSupportReply(ticket.id);
      return ticket;
    } catch (error: any) {
      console.error('Error creating ticket:', error);
      toast.error('Failed to create ticket. Please try again.');
      return null;
    }
  }, [userRole?.userId]);

  // Select ticket and load messages
  const selectTicket = useCallback(async (ticketId: string) => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (ticket) {
      setCurrentTicket(ticket);
      currentTicketRef.current = ticket;
      await loadTicketMessages(ticketId);
      await markMessagesAsRead(ticketId, true);
    }
  }, [tickets]);

  // Load messages for a ticket
  const loadTicketMessages = useCallback(async (ticketId: string) => {
    setIsLoadingMessages(true);
    setHasMoreMessages(false);
    oldestMessageIdRef.current = null;

    try {
      const { data, error } = await supabase
        .from('messages')
        .select('id, conversation_id, ticket_id, sender_id, sender_role, content, attachment_url, attachment_type, read_at, created_at, is_drop_issue, is_ai_generated')
        .eq('ticket_id', ticketId)
        .order('created_at', { ascending: false })
        .limit(51);

      if (error) throw error;

      const rawMessages = data || [];
      const hasMore = rawMessages.length > 50;
      const messagesData = rawMessages.slice(0, 50).reverse(); // Reverse to show oldest first
      setMessages(messagesData);
      loadedTargetIdRef.current = ticketId;

      if (messagesData.length > 0) {
        oldestMessageIdRef.current = messagesData[0].id;
      }
      setHasMoreMessages(hasMore);
    } catch (error: any) {
      console.error('Error loading ticket messages:', error);
      toast.error('Failed to load messages');
    } finally {
      setIsLoadingMessages(false);
    }
  }, []);

  // Close ticket (admin only)
  const closeTicket = useCallback(async (ticketId: string) => {
    if (!isAdmin || !userRole?.userId) {
      toast.error('Only admins can close tickets');
      return;
    }

    try {
      const { error } = await supabase.rpc('close_ticket', {
        p_ticket_id: ticketId,
      });

      if (error) throw error;

      // Update ticket in list
      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticketId ? { ...t, status: 'Closed' as TicketStatus } : t
        )
      );

      if (currentTicket?.id === ticketId) {
        setCurrentTicket((prev) => {
          if (!prev) return null;
          const updated = { ...prev, status: 'Closed' as TicketStatus };
          currentTicketRef.current = updated;
          return updated;
        });
      }

      toast.success('Ticket closed');
    } catch (error: any) {
      console.error('Error closing ticket:', error);
      toast.error('Failed to close ticket. Please try again.');
    }
  }, [isAdmin, userRole?.userId, currentTicket]);

  // Real-time subscriptions
  useEffect(() => {
    if (!userRole?.userId) return;

    // Use stable channel names with user ID to avoid conflicts
    const conversationsChannelName = `conversations-changes-${userRole.userId}`;
    const messagesChannelName = `messages-changes-${userRole.userId}`;
    const typingChannelName = `typing-indicators-${userRole.userId}`;

    // Subscribe to conversation changes
    const conversationsChannel = supabase
      .channel(conversationsChannelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'conversations',
          filter: isAdmin ? undefined : `user_id=eq.${userRole.userId}`,
        },
        async (payload) => {
          console.log('Conversation change event:', payload.eventType, payload.new || payload.old);

          if (payload.eventType === 'INSERT' && payload.new) {
            // Optimistically add new conversation
            const newConv = payload.new as Conversation;

            // Fetch user profile for the new conversation
            if (newConv.user_id) {
              const { data: profile } = await supabase
                .from('profiles')
                .select('id, name, email')
                .eq('id', newConv.user_id)
                .single();

              const conversationWithUser = {
                ...newConv,
                user: profile || null,
                unread_count: 0,
              };

              setConversations((prev) => {
                // Check if conversation already exists (avoid duplicates)
                if (prev.some(c => c.id === conversationWithUser.id)) {
                  return prev;
                }
                return [conversationWithUser, ...prev];
              });
            }
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            // Optimistically update existing conversation
            const updatedConv = payload.new as Conversation;
            setConversations((prev) =>
              prev.map((conv) =>
                conv.id === updatedConv.id
                  ? { ...conv, ...updatedConv }
                  : conv
              )
            );

            // If it's the current conversation, update it
            const currentConv = currentConversationRef.current;
            if (currentConv?.id === updatedConv.id) {
              const updated = { ...currentConv, ...updatedConv };
              setCurrentConversation(updated);
              currentConversationRef.current = updated;
            }
          }

          // Refresh unread counts after conversation updates
          if (isAdmin) {
            queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });
            const count = await getUnreadCount();
            setUnreadCount(count);
          }
        }
      )
      .subscribe((status) => {
        console.log('Conversations subscription status:', status);
        if (status === 'SUBSCRIBED') {
          console.log('✅ Conversations subscription active');
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Conversations subscription error');
        }
      });

    conversationsChannelRef.current = conversationsChannel;

    // Subscribe to ticket changes
    const ticketsChannelName = `tickets-changes-${userRole.userId}`;
    const ticketsChannel = supabase
      .channel(ticketsChannelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'tickets',
          filter: isAdmin ? undefined : `user_id=eq.${userRole.userId}`,
        },
        async (payload) => {
          console.log('Ticket change event:', payload.eventType, payload.new || payload.old);

          if (payload.eventType === 'INSERT' && payload.new) {
            const newTicket = payload.new as Ticket;

            // Fetch user profile for the new ticket
            if (newTicket.user_id) {
              const { data: profile } = await supabase
                .from('profiles')
                .select('id, name, email')
                .eq('id', newTicket.user_id)
                .single();

              const ticketWithUser = {
                ...newTicket,
                user: profile || null,
              };

              setTickets((prev) => {
                if (prev.some(t => t.id === ticketWithUser.id)) {
                  return prev;
                }
                return [ticketWithUser, ...prev];
              });
            }
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            const updatedTicket = payload.new as Ticket;
            setTickets((prev) =>
              prev.map((t) =>
                t.id === updatedTicket.id
                  ? { ...t, ...updatedTicket }
                  : t
              )
            );

            // If it's the current ticket, update it
            const currentTicket = currentTicketRef.current;
            if (currentTicket?.id === updatedTicket.id) {
              const updated = { ...currentTicket, ...updatedTicket };
              setCurrentTicket(updated);
              currentTicketRef.current = updated;
            }
          }
        }
      )
      .subscribe((status) => {
        console.log('Tickets subscription status:', status);
        if (status === 'SUBSCRIBED') {
          console.log('✅ Tickets subscription active');
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Tickets subscription error');
        }
      });

    ticketsChannelRef.current = ticketsChannel;

    // Subscribe to message inserts - listen to all messages to update ticket/conversation list
    const messagesChannel = supabase
      .channel(messagesChannelName)
      .on(
        'postgres_changes',
        {
          event: '*', // Listen to INSERT and UPDATE
          schema: 'public',
          table: 'messages',
        },
        async (payload) => {
          // Use refs to get current ticket/conversation (avoids stale closure)
          const currentTicket = currentTicketRef.current;
          const currentConv = currentConversationRef.current;

          if (payload.eventType === 'INSERT') {
            const newMessage = payload.new as Message;
            console.log('New message received:', newMessage.id, 'ticket:', newMessage.ticket_id, 'conversation:', newMessage.conversation_id);

            // Check if message already exists OR if it's from current user (already added by sendMessage)
            setMessages((prev) => {
              if (prev.some(m => m.id === newMessage.id)) {
                return prev; // Already exists
              }

              // Skip adding if it's from current user (sendMessage already added it)
              if (newMessage.sender_id === userRole.userId) {
                return prev;
              }

              // If it's for the current ticket, add it
              if (currentTicket && newMessage.ticket_id === currentTicket.id) {
                return [...prev, newMessage];
              }

              // If it's for the current conversation, add it
              if (currentConv && newMessage.conversation_id === currentConv.id) {
                return [...prev, newMessage];
              }
              return prev;
            });

            // Update ticket's last_message_at in the list
            if (newMessage.ticket_id) {
              setTickets((prev) =>
                prev.map((t) =>
                  t.id === newMessage.ticket_id
                    ? {
                      ...t,
                      last_message_at: newMessage.created_at,
                    }
                    : t
                )
              );

              // If it's for the current ticket, handle it
              if (currentTicket && newMessage.ticket_id === currentTicket.id) {
                // Auto-mark as read if we're viewing the ticket
                if (isAtBottomRef.current && newMessage.sender_id !== userRole.userId) {
                  markMessagesAsRead(currentTicket.id, true).catch(console.error);
                }
              }
            }

            // Update conversation's last_message_at in the list
            if (newMessage.conversation_id) {
              setConversations((prev) =>
                prev.map((conv) =>
                  conv.id === newMessage.conversation_id
                    ? {
                      ...conv,
                      last_message_at: newMessage.created_at,
                      last_message: newMessage,
                      last_sender_role: newMessage.sender_role,
                      has_drop_issue: newMessage.is_drop_issue ? true : conv.has_drop_issue,
                      // Increment unread count if message is not from current user
                      unread_count: (newMessage.is_ai_generated || (isAdmin && newMessage.sender_role === 'admin')) ? 0 : (!newMessage.is_ai_generated && (isAdmin ? newMessage.sender_role === 'user' : newMessage.sender_id !== userRole.userId))
                        ? (conv.unread_count || 0) + 1
                        : conv.unread_count
                    }
                    : conv
                )
              );

              // If it's for the current conversation, handle it
              if (currentConv && newMessage.conversation_id === currentConv.id) {
                // Auto-mark as read if we're viewing the conversation
                if (isAtBottomRef.current && newMessage.sender_id !== userRole.userId) {
                  markMessagesAsRead(currentConv.id, false).catch(console.error);
                }
              }
            }

            // Show browser notification if tab is hidden and message is not from current user
            if (newMessage.sender_id !== userRole.userId && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
              new Notification('New support message', {
                body: newMessage.content.substring(0, 100),
                icon: '/favicon.svg',
              });
            }
          } else if (payload.eventType === 'UPDATE') {
            const updatedMessage = payload.new as Message;
            console.log('Message updated:', updatedMessage.id, 'read_at:', updatedMessage.read_at);

            // Update message in local state (specifically for read receipts)
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === updatedMessage.id
                  ? { ...msg, read_at: updatedMessage.read_at }
                  : msg
              )
            );

            // If a message was marked as read by someone else, update the unread count in the list
            if (updatedMessage.read_at) {
              if (updatedMessage.conversation_id) {
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === updatedMessage.conversation_id
                      ? { ...c, unread_count: Math.max(0, (c.unread_count || 0) - 1) }
                      : c
                  )
                );
              }
              if (updatedMessage.ticket_id) {
                setTickets((prev) =>
                  prev.map((t) =>
                    t.id === updatedMessage.ticket_id
                      ? { ...t, unread_count: Math.max(0, (t.unread_count || 0) - 1) }
                      : t
                  )
                );
              }
            }
          }

          // Update unread count for admins
          if (isAdmin) {
            queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });
            const count = await getUnreadCount();
            setUnreadCount(count);
          }
        }
      )
      .subscribe((status) => {
        console.log('Messages subscription status:', status);
        if (status === 'SUBSCRIBED') {
          console.log('✅ Messages subscription active');
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Messages subscription error');
        }
      });

    messagesChannelRef.current = messagesChannel;

    // Subscribe to typing indicators for current conversation
    const typingChannel = supabase
      .channel(typingChannelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'typing_indicators',
        },
        async (payload) => {
          // Use ref to get current conversation (avoids stale closure)
          const currentConv = currentConversationRef.current;
          if (!currentConv) return;

          const newRec = (payload.new || {}) as any;
          const oldRec = (payload.old || {}) as any;
          const changedConvId = newRec.conversation_id || oldRec.conversation_id;
          const changedUserId = newRec.user_id || oldRec.user_id;

          if (changedConvId && changedConvId !== currentConv.id) return;
          if (changedUserId && changedUserId === userRole.userId) return;

          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            setTypingIndicators((prev) => {
              const filtered = prev.filter((item) => item.user_id !== newRec.user_id);
              return newRec.is_typing ? [...filtered, newRec] : filtered;
            });
            return;
          }

          // For DELETE events, remove the user from in-memory state directly without querying DB
          if (payload.eventType === 'DELETE') {
            const deletedUserId = oldRec?.user_id;
            if (deletedUserId) {
              setTypingIndicators((prev) => prev.filter((item) => item.user_id !== deletedUserId));
              return;
            }
          }

          const { data } = await supabase
            .from('typing_indicators')
            .select('id, user_id, conversation_id, is_typing, updated_at')
            .eq('conversation_id', currentConv.id)
            .eq('is_typing', true)
            .neq('user_id', userRole.userId);

          setTypingIndicators(data || []);
        }
      )
      .subscribe((status) => {
        console.log('Typing indicators subscription status:', status);
        if (status === 'SUBSCRIBED') {
          console.log('✅ Typing indicators subscription active');
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Typing indicators subscription error');
        }
      });

    typingChannelRef.current = typingChannel;

    return () => {
      console.log('Cleaning up real-time subscriptions');
      if (conversationsChannelRef.current) {
        supabase.removeChannel(conversationsChannelRef.current);
      }
      if (ticketsChannelRef.current) {
        supabase.removeChannel(ticketsChannelRef.current);
      }
      if (messagesChannelRef.current) {
        supabase.removeChannel(messagesChannelRef.current);
      }
      if (typingChannelRef.current) {
        supabase.removeChannel(typingChannelRef.current);
      }
      // Clear all typing timeouts
      typingTimeoutsRef.current.forEach((timeout) => clearTimeout(timeout));
      typingTimeoutsRef.current.clear();
    };
  }, [userRole?.userId, isAdmin, getUnreadCount, markMessagesAsRead]); // Removed currentConversation and other callbacks from deps to prevent recreation

  // Presence heartbeat - removed 20s typing_indicators upsert to prevent unnecessary DB writes & Realtime broadcast storms.
  // Typing state is now updated strictly when the user is actively typing via setTyping().
  useEffect(() => {
    if (presenceHeartbeatRef.current) {
      clearInterval(presenceHeartbeatRef.current);
      presenceHeartbeatRef.current = null;
    }
  }, [currentConversation?.id, userRole?.userId]);

  // Auto-select conversation for non-admin users (always select the single conversation)
  useEffect(() => {
    // Wait for userRole to be loaded before attempting to create/select conversations
    if (isLoadingUserRole) {
      return;
    }

    if (!isAdmin && userRole?.userId && !isLoadingConversations) {
      // If we have a conversation but it's not selected (or different), select it
      if (conversations.length > 0) {
        const conv = conversations[0];
        if (!currentConversationRef.current || conv.id !== currentConversationRef.current.id) {
          console.log('Auto-selecting conversation:', conv.id);
          setCurrentConversation(conv);
          currentConversationRef.current = conv;
          if (loadedTargetIdRef.current !== conv.id || messagesRef.current.length === 0) {
            loadMessages(conv.id);
          }
          markMessagesAsRead(conv.id);
        }
      }
    }
  }, [isAdmin, userRole?.userId, conversations, isLoadingConversations, isLoadingUserRole, loadMessages, markMessagesAsRead]);

  // Load tickets on mount (prioritize tickets over conversations)
  useEffect(() => {
    // Wait for userRole to be loaded
    if (isLoadingUserRole) {
      return;
    }

    if (userRole?.userId) {
      console.log('Loading tickets for user:', userRole.userId, 'isAdmin:', isAdmin);
      if (isAdmin) {
        loadAllTickets();
        getUnreadCount().then(setUnreadCount);
      } else {
        loadTickets();
      }
    }
  }, [userRole?.userId, isAdmin, isLoadingUserRole, loadTickets, loadAllTickets, getUnreadCount]);

  // Load conversations on mount (legacy, kept for backward compatibility)
  useEffect(() => {
    // Wait for userRole to be loaded
    if (isLoadingUserRole) {
      return;
    }

    if (userRole?.userId) {
      console.log('Loading conversations for user:', userRole.userId, 'isAdmin:', isAdmin);
      if (isAdmin) {
        loadAllConversations();
      } else {
        loadConversations();
      }
    }
  }, [userRole?.userId, isAdmin, isLoadingUserRole, loadConversations, loadAllConversations]);

  // Request notification permission
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  // Check if any admin is online (prefers Realtime channel presence, falls back to DB with 10m cache)
  const checkAdminPresence = useCallback(async () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    // 1. First check local Realtime presence state from 'online-users' channel (zero DB queries)
    try {
      const channels = supabase.getChannels();
      const presenceChannel = channels.find(ch => ch.topic === 'realtime:online-users');
      if (presenceChannel) {
        const state = presenceChannel.presenceState();
        const hasOnlineAdmin = Object.values(state).some((presences: any) =>
          Array.isArray(presences) && presences.some((p: any) => p?.role === 'admin')
        );
        if (hasOnlineAdmin) {
          setIsAdminOnline(true);
          return;
        }
      }
    } catch (_) {
      // Fall through to cached DB check
    }

    // 2. Cooldown check: at most once every 10 minutes from DB
    const cacheKey = 'boostup_admin_presence_check';
    const valKey = 'boostup_admin_presence_val';
    const now = Date.now();
    try {
      const lastCheck = sessionStorage.getItem(cacheKey);
      if (lastCheck && now - parseInt(lastCheck, 10) < 10 * 60 * 1000) {
        const cachedVal = sessionStorage.getItem(valKey);
        if (cachedVal !== null) {
          setIsAdminOnline(cachedVal === 'true');
          return;
        }
      }
    } catch (_) {}

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id')
        .eq('role', 'admin')
        .gt('last_seen_at', new Date(now - 15 * 60 * 1000).toISOString())
        .limit(1);

      if (error) throw error;
      const online = Boolean(data && data.length > 0);
      setIsAdminOnline(online);
      try {
        sessionStorage.setItem(cacheKey, String(now));
        sessionStorage.setItem(valKey, String(online));
      } catch (_) {}
    } catch (error) {
      console.error('Error checking admin presence:', error);
    }
  }, []);

  // Global presence check and throttled user presence update (once per 2h per session)
  useEffect(() => {
    if (isLoadingUserRole || !userRole?.userId) return;

    // Initial admin presence check
    checkAdminPresence();
    
    // Update user's last_seen_at in DB at most once per 2 hours per session
    const lastSeenKey = `boostup_last_seen_${userRole.userId}`;
    let shouldUpdateLastSeen = true;
    try {
      const lastSeenTime = sessionStorage.getItem(lastSeenKey);
      if (lastSeenTime && Date.now() - parseInt(lastSeenTime, 10) < 2 * 60 * 60 * 1000) {
        shouldUpdateLastSeen = false;
      }
    } catch (_) {}

    if (shouldUpdateLastSeen) {
      try {
        sessionStorage.setItem(lastSeenKey, String(Date.now()));
      } catch (_) {}
      supabase
        .from('profiles')
        .update({ last_seen_at: new Date().toISOString() })
        .eq('id', userRole.userId)
        .then(({ error }) => {
          if (error) console.error('Initial presence update failed:', error);
        })
        .catch((err) => {
          console.error('Initial presence update error:', err);
        });
    }

    // Periodic admin presence check (every 10 minutes, skipped when tab is hidden, no DB write)
    globalPresenceHeartbeatRef.current = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      checkAdminPresence();
    }, 600000);

    return () => {
      if (globalPresenceHeartbeatRef.current) {
        clearInterval(globalPresenceHeartbeatRef.current);
      }
    };
  }, [userRole?.userId, isLoadingUserRole, checkAdminPresence]);

  const value: SupportContextType = {
    // Ticket state
    tickets: Array.isArray(tickets) ? tickets : [],
    currentTicket,
    isLoadingTickets,
    isLoadingMoreTickets,
    hasMoreTickets,
    // Conversation state (legacy)
    conversations,
    currentConversation,
    typingIndicators,
    isLoadingConversations,
    isLoadingMoreConversations,
    hasMoreConversations,
    // Shared state
    messages,
    isLoadingMessages,
    isLoadingMoreMessages,
    hasMoreMessages,
    isAdminOnline,
    isAiTyping,
    unreadCount,
    isAdmin,
    // Ticket methods
    loadTickets,
    loadAllTickets,
    loadMoreTickets,
    createTicket,
    selectTicket,
    loadTicketMessages,
    sendTicketMessage,
    closeTicket,
    // Shared methods
    loadMessages,
    loadMoreMessages,
    sendMessage,
    editMessage,
    deleteMessage,
    markMessagesAsRead,
    getUnreadCount,
    // Conversation methods (legacy)
    loadConversations,
    loadAllConversations,
    loadMoreConversations,
    getOrCreateConversation,
    selectConversation,
    setTyping,
    updateConversationStatus,
    closeConversation,
    assignConversation,
    setPriority,
    addTag,
    removeTag,
    addAdminNote,
    getAdminNotes,
  };

  return <SupportContext.Provider value={value}>{children}</SupportContext.Provider>;
};

