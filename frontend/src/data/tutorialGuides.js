import { Heart, Users, Wallet } from 'lucide-react';

/**
 * Shared video guide items used by both the floating phone tutorial sheet
 * and the dashboard video guide announcement bar.
 */
export const PHONE_VIDEO_GUIDES = [
  {
    id: 'likes',
    Icon: Heart,
    iconColor: 'text-[#ff3b6c]',
    iconBg: 'bg-[#fff0f3]',
    titlePrefix: 'I want to ',
    highlightText: 'buy likes',
    highlightColor: 'text-[#ff3b6c]',
    titleSuffix: '',
    subtitle: 'Get real likes for your TikTok videos.',
    chevronColor: 'text-[#ff3b6c]',
    borderColor: 'border-pink-100 hover:border-pink-300',
    videoUrl: '/likes-and-views.mp4',
    modalTitle: 'How to Buy Likes',
  },
  {
    id: 'followers',
    Icon: Users,
    iconColor: 'text-[#2563eb]',
    iconBg: 'bg-[#eff6ff]',
    titlePrefix: 'I want to ',
    highlightText: 'buy followers',
    highlightColor: 'text-[#2563eb]',
    titleSuffix: '',
    subtitle: 'Grow your followers and get noticed.',
    chevronColor: 'text-[#2563eb]',
    borderColor: 'border-blue-100 hover:border-blue-300',
    videoUrl: '/followers.mp4',
    modalTitle: 'How to Buy Followers',
  },
  {
    id: 'deposit',
    Icon: Wallet,
    iconColor: 'text-[#16a34a]',
    iconBg: 'bg-[#f0fdf4]',
    titlePrefix: 'I want to ',
    highlightText: 'add money',
    highlightColor: 'text-[#16a34a]',
    titleSuffix: ' to my account',
    subtitle: 'Add balance to your account easily.',
    chevronColor: 'text-[#16a34a]',
    borderColor: 'border-emerald-100 hover:border-emerald-300',
    videoUrl: '/deposit.mp4',
    modalTitle: 'How to Add Money (Deposit)',
  },
];
