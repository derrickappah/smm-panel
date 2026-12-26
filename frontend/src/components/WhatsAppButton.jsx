import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import { X, MessageCircle, Phone } from 'lucide-react';
import { trackMetaEvent } from '@/lib/metaPixel';
import HelpMenuOverlay from './HelpMenuOverlay';
import PhoneTutorialBottomSheet from './PhoneTutorialBottomSheet';
import LifetimeRewardWidget from './LifetimeRewardWidget';

const getTelegramUrl = (account) => {
  const trimmed = (account || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(t\.me|telegram\.me)\//i.test(trimmed)) return `https://${trimmed}`;
  const cleanHandle = trimmed.replace(/^@+/, '');
  return cleanHandle ? `https://t.me/${cleanHandle}` : '';
};

const trackFloatingIconClick = (icon) => {
  try {
    if (typeof window === 'undefined') return;
    fetch('/api/auth/log-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        action_type: 'support_icon_click',
        description: `Clicked floating ${icon} icon`,
        severity: 'info',
        metadata: {
          icon,
          path: window.location.pathname
        }
      })
    }).catch(() => {});
  } catch {
    // Non-blocking telemetry
  }
};

const WhatsAppButton = ({ message, className = "", user }) => {
  const { whatsappNumber, telegramAccount } = usePaymentMethods();
  const telegramUrl = getTelegramUrl(telegramAccount);
  const buttonRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState(() => {
    // Always start in bottom-right corner (ignore saved position for now)
    // Shifted higher up to avoid phone button being off-screen initially
    const initialX = typeof window !== 'undefined' ? window.innerWidth - 80 : 320;
    const initialY = typeof window !== 'undefined' ? window.innerHeight - 160 : 640;
    return { x: initialX, y: initialY };
  });
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [hasDragged, setHasDragged] = useState(false);
  const navigate = useNavigate();
  const [showPopup, setShowPopup] = useState(false);
  const [showPhoneBottomSheet, setShowPhoneBottomSheet] = useState(false);
  const [showLiveAgentBadge, setShowLiveAgentBadge] = useState(true);
  const [hasBeenTapped, setHasBeenTapped] = useState(() => {
    // Check localStorage to see if user has already tapped the button
    return localStorage.getItem('whatsapp-button-tapped') === 'true';
  });


  // Save position to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem('whatsapp-button-position', JSON.stringify(position));
  }, [position]);

  // Save tapped state to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem('whatsapp-button-tapped', hasBeenTapped.toString());
  }, [hasBeenTapped]);

  // Update position when window resizes
  useEffect(() => {
    const handleResize = () => {
      const maxY = window.innerHeight - (telegramUrl ? 150 : 80);
      setPosition(prev => {
        if (!hasDragged) {
          return {
            x: window.innerWidth - 80,
            y: window.innerHeight - 160
          };
        }
        return {
          x: Math.min(prev.x, window.innerWidth - 80),
          y: Math.min(prev.y, maxY)
        };
      });
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [telegramUrl, hasDragged]);

  const handleMouseDown = (e) => {
    // Start dragging when clicking anywhere on the container (but not on the image or svg)
    if (!e.target.closest('img') && !e.target.closest('svg')) {
      setIsDragging(true);
      setHasDragged(false);
      setHasBeenTapped(true); // Stop pulsing when dragged
      const rect = buttonRef.current.getBoundingClientRect();
      setDragOffset({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      });
      e.preventDefault();
    }
  };

  const handleTouchStart = (e) => {
    // Start dragging when touching anywhere on the container (but not on the image or svg)
    if (!e.target.closest('img') && !e.target.closest('svg')) {
      setIsDragging(true);
      setHasDragged(false);
      setHasBeenTapped(true); // Stop pulsing when dragged
      const rect = buttonRef.current.getBoundingClientRect();
      const touch = e.touches[0];
      setDragOffset({
        x: touch.clientX - rect.left,
        y: touch.clientY - rect.top
      });
      e.preventDefault();
    }
  };

  const handleMouseMove = (e) => {
    if (isDragging) {
      setHasDragged(true);
      const newX = e.clientX - dragOffset.x;
      const newY = e.clientY - dragOffset.y;

      // Keep button within viewport bounds
      const maxX = window.innerWidth - 80;
      const maxY = window.innerHeight - (telegramUrl ? 150 : 80);

      setPosition({
        x: Math.max(0, Math.min(newX, maxX)),
        y: Math.max(0, Math.min(newY, maxY))
      });
    }
  };

  const handleTouchMove = (e) => {
    if (isDragging) {
      setHasDragged(true);
      const touch = e.touches[0];
      const newX = touch.clientX - dragOffset.x;
      const newY = touch.clientY - dragOffset.y;

      // Keep button within viewport bounds
      const maxX = window.innerWidth - 80;
      const maxY = window.innerHeight - (telegramUrl ? 150 : 80);

      setPosition({
        x: Math.max(0, Math.min(newX, maxX)),
        y: Math.max(0, Math.min(newY, maxY))
      });
      e.preventDefault();
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleTouchEnd = () => {
    setIsDragging(false);
  };

  const [isTikTok, setIsTikTok] = useState(false);

  useEffect(() => {
    const isTikTokBrowser = /TikTok/i.test(navigator.userAgent);
    setIsTikTok(isTikTokBrowser);
  }, []);

  // Cycle LIVE AGENT badge: visible for 5s, hidden for 3s
  useEffect(() => {
    if (!telegramUrl) return;
    const timeout = setTimeout(
      () => setShowLiveAgentBadge((prev) => !prev),
      showLiveAgentBadge ? 5000 : 3000
    );
    return () => clearTimeout(timeout);
  }, [telegramUrl, showLiveAgentBadge]);

  const getWhatsAppUrl = () => {
    const number = whatsappNumber || "";
    // Format: https://wa.me/233XXXXXXXXX (no +, no spaces)
    const cleanNumber = number.replace(/\D/g, '');
    const finalNumber = cleanNumber.startsWith('0') ? cleanNumber.substring(1) : cleanNumber;
    return `https://wa.me/233${finalNumber}`;
  };

  // Add global mouse and touch event listeners when dragging
  useEffect(() => {
    if (isDragging) {
      // Mouse events
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);

      // Touch events
      document.addEventListener('touchmove', handleTouchMove, { passive: false });
      document.addEventListener('touchend', handleTouchEnd);

      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
    } else {
      // Mouse events
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);

      // Touch events
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);

      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    return () => {
      // Mouse events
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);

      // Touch events
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);

      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  return (
    <>
      {/* CSS for pulsing glow animation */}
      <style>
        {`
          @keyframes pulse-glow {
            0% {
              box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.7);
            }
            50% {
              box-shadow: 0 0 0 10px rgba(239, 68, 68, 0);
            }
            100% {
              box-shadow: 0 0 0 0 rgba(239, 68, 68, 0);
            }
          }
        `}
      </style>

      <div
        ref={buttonRef}
        style={{
          position: 'fixed',
          left: `${position.x}px`,
          top: `${position.y}px`,
          zIndex: 100,
          cursor: isDragging ? 'grabbing' : 'grab',
          touchAction: 'none',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px'
        }}
        onMouseDown={handleMouseDown}
        onTouchStart={handleTouchStart}
      >
        {/* WhatsApp Popup */}
        {showPopup && (
          <HelpMenuOverlay 
            onClose={() => setShowPopup(false)} 
            whatsappUrl={getWhatsAppUrl()} 
          />
        )}

        {/* Floating Phone Tutorial Bottom Sheet */}
        {showPhoneBottomSheet && (
          <PhoneTutorialBottomSheet 
            onClose={() => setShowPhoneBottomSheet(false)} 
          />
        )}

        {/* Fallback Message for TikTok WebView */}
        {isTikTok && (
          <div
            className={`bg-black/80 text-white text-[10px] py-1 px-2 rounded-md pointer-events-none select-none ${
              position.x > (typeof window !== 'undefined' ? window.innerWidth / 2 : 200)
                ? 'absolute right-0 bottom-full mb-2 text-right whitespace-nowrap'
                : 'whitespace-nowrap'
            }`}
            style={{
              transform: 'translateY(-4px)',
              boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
            }}
          >
            If WhatsApp does not open, tap the three dots (•••) <br />
            in the top right and choose ‘Open in browser’.
          </div>
        )}

        {/* Lifetime Deposit Rewards Floating Button (moves with WhatsApp stack) */}
        <LifetimeRewardWidget user={user} isDragging={isDragging} hasDragged={hasDragged} />

        <button
          onClick={(e) => {
            if (!hasDragged) {
              setHasBeenTapped(true);
              if (!showPopup) {
                trackFloatingIconClick('whatsapp');
              }
              setShowPopup(!showPopup);
            }
          }}
          className={`bg-green-500 hover:bg-green-600 text-white p-4 rounded-full shadow-lg hover:shadow-xl transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 relative flex items-center justify-center ${className}`}
          aria-label="Chat on WhatsApp"
          title="Chat on WhatsApp"
          style={{
            cursor: isDragging ? 'grabbing' : 'pointer',
            width: '56px',
            height: '56px',
            animation: !hasBeenTapped ? 'pulse-glow 2s ease-in-out infinite' : 'none'
          }}
        >
          <img
            src="/rYZqPCBaG70.png"
            alt="WhatsApp"
            className="w-6 h-6 select-none pointer-events-none"
            draggable={false}
          />

          {/* Notification Indicator */}
          <div className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-bold rounded-full w-4 h-4 flex items-center justify-center shadow-md border-2 border-white">
            <span className="text-[10px] leading-none">!</span>
          </div>
        </button>

        {telegramUrl && (
          <div className="relative flex items-center">
            {!isDragging && (
              <div
                className={`pointer-events-none select-none absolute top-1/2 -translate-y-1/2 flex items-center gap-1.5 bg-[#0088cc] text-white text-[10px] font-bold tracking-wider uppercase px-2.5 py-1 rounded-md shadow-md whitespace-nowrap transition-opacity duration-300 ${
                  showLiveAgentBadge ? 'opacity-95' : 'opacity-0'
                } ${
                  position.x > (typeof window !== 'undefined' ? window.innerWidth / 2 : 200)
                    ? 'right-full mr-2.5'
                    : 'left-full ml-2.5'
                }`}
                aria-hidden="true"
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-300 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-400 ring-1 ring-green-200/70" />
                </span>
                <span>LIVE AGENT</span>
                <span
                  className={`absolute top-1/2 -translate-y-1/2 w-2 h-2 bg-[#0088cc] rotate-45 ${
                    position.x > (typeof window !== 'undefined' ? window.innerWidth / 2 : 200)
                      ? '-right-1'
                      : '-left-1'
                  }`}
                />
              </div>
            )}

            <button
              onClick={() => {
                if (!hasDragged) {
                  setHasBeenTapped(true);
                  trackFloatingIconClick('telegram');
                  window.open(telegramUrl, '_blank', 'noopener,noreferrer');
                }
              }}
              className="bg-[#229ED9] hover:bg-[#1e8cc2] text-white p-4 rounded-full shadow-lg hover:shadow-xl transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-[#229ED9] focus:ring-offset-2 relative flex items-center justify-center"
              aria-label="Chat with Live Agent on Telegram"
              title="Chat with Live Agent on Telegram"
              style={{
                cursor: isDragging ? 'grabbing' : 'pointer',
                width: '56px',
                height: '56px'
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-6 h-6 select-none pointer-events-none"
                aria-hidden="true"
              >
                <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </>
  );
};

export default WhatsAppButton;