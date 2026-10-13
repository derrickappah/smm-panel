import React, { useState, useEffect } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabase';

interface ConnectionStatusProps {
  userId?: string;
  conversationId?: string;
}

export const ConnectionStatus: React.FC<ConnectionStatusProps> = ({ userId, conversationId }) => {
  const [isOnline, setIsOnline] = useState<boolean | null>(null);

  useEffect(() => {
    if (!userId || !conversationId) {
      setIsOnline(null);
      return;
    }

    const checkPresence = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      // 1. Check local Realtime presence state from 'online-users' channel (zero DB queries)
      try {
        const channels = supabase.getChannels();
        const presenceChannel = channels.find(ch => ch.topic === 'realtime:online-users');
        if (presenceChannel) {
          const state = presenceChannel.presenceState();
          if (state[userId] && Array.isArray(state[userId]) && state[userId].length > 0) {
            setIsOnline(true);
            return;
          }
        }
      } catch (_) {}

      try {
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

        // Check user's profile last_seen_at timestamp
        const { data: profile } = await supabase
          .from('profiles')
          .select('last_seen_at')
          .eq('id', userId)
          .maybeSingle();

        if (profile?.last_seen_at && new Date(profile.last_seen_at) >= fiveMinutesAgo) {
          setIsOnline(true);
          return;
        }

        // Fallback: check last message timestamp (within 5 minutes)
        const { data: lastMessages } = await supabase
          .from('messages')
          .select('created_at')
          .eq('conversation_id', conversationId)
          .eq('sender_id', userId)
          .order('created_at', { ascending: false })
          .limit(1);

        if (lastMessages && lastMessages.length > 0 && lastMessages[0].created_at) {
          const messageTime = new Date(lastMessages[0].created_at);
          if (messageTime >= fiveMinutesAgo) {
            setIsOnline(true);
            return;
          }
        }

        setIsOnline(false);
      } catch (error) {
        console.error('Error checking user presence:', error);
        setIsOnline(null);
      }
    };

    // Check immediately
    checkPresence();

    // Check every 3 minutes (instead of 60s)
    const interval = setInterval(checkPresence, 180000);

    return () => clearInterval(interval);
  }, [userId, conversationId]);

  // Don't render if no userId/conversationId provided or status is unknown
  if (!userId || !conversationId || isOnline === null) {
    return null;
  }

  return (
    <Badge
      variant="outline"
      className={`flex items-center gap-1.5 ${
        isOnline
          ? 'bg-green-100 text-green-700 border-green-200'
          : 'bg-red-100 text-red-700 border-red-200'
      }`}
    >
      {isOnline ? (
        <>
          <Wifi className="w-3 h-3" />
          Online
        </>
      ) : (
        <>
          <WifiOff className="w-3 h-3" />
          Offline
        </>
      )}
    </Badge>
  );
};

