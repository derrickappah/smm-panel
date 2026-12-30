import React, { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { SupportProvider, useSupport } from '@/contexts/support-context';
import { SupportChat } from '@/components/support/SupportChat';
import { TicketForm } from '@/components/support/TicketForm';
import { TicketList } from '@/components/support/TicketList';
import Navbar from '@/components/Navbar';
import SEO from '@/components/SEO';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { MessageSquare, FileText, History } from 'lucide-react';
import { trackMetaEvent } from '@/lib/metaPixel';

const SupportPageContent = ({ user, onLogout }) => {
  const {
    currentConversation,
    getOrCreateConversation,
    isLoadingConversations,
    selectConversation
  } = useSupport();

  const hasInitializedRef = React.useRef(false);

  // Automatically get or create conversation on mount (only once)
  React.useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;

    let isMounted = true;
    const initChat = async () => {
      trackMetaEvent('Contact', { method: 'Live Chat' });
      const conv = await getOrCreateConversation();
      if (conv && isMounted && (!currentConversation || currentConversation.id !== conv.id)) {
        selectConversation(conv.id, conv);
      }
    };
    initChat();
    return () => {
      isMounted = false;
    };
  }, []);

  return (
    <div className="fixed inset-0 h-[100dvh] w-full flex flex-col bg-white overflow-hidden">
      <SEO
        title="Support Center - Live Chat | BoostUp GH"
        description="Chat with our 24/7 support team for assistance with your account, orders, and more."
        keywords={['support', 'help', 'live chat', 'contact']}
        canonical="/support"
      />
      <Helmet>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=0, viewport-fit=cover" />
      </Helmet>
      <div className="flex-shrink-0 z-30 bg-white">
        <Navbar user={user} onLogout={onLogout} />
      </div>

      <main className="flex-1 w-full min-h-0 overflow-hidden">
        <SupportChat />
      </main>
    </div>
  );
};

const SupportPage = ({ user, onLogout }) => {
  return (
    <SupportProvider>
      <SupportPageContent user={user} onLogout={onLogout} />
    </SupportProvider>
  );
};

export default SupportPage;
