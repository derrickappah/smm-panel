import React, { memo, useEffect } from 'react';
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from '@/components/ui/command';
import { HOME_NAV_ITEM, ALL_NAV_GROUPS } from './adminNavConfig';
import { RefreshCw, ArrowUpRight, Search, Clock } from 'lucide-react';

const AdminCommandPalette = memo(({
  open,
  onOpenChange,
  onSectionChange,
  onRefresh,
  onNavigateUserDashboard,
}) => {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onOpenChange]);

  const handleSelectSection = (sectionId) => {
    onSectionChange(sectionId);
    onOpenChange(false);
  };

  const HomeIcon = HOME_NAV_ITEM.icon;

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Jump to any of 50 admin sections or actions..." />
      <CommandList className="max-h-[380px]">
        <CommandEmpty>No matching admin section found.</CommandEmpty>

        <CommandGroup heading="Quick Actions">
          <CommandItem
            value="dashboard home overview"
            onSelect={() => handleSelectSection('dashboard')}
            className="rounded-lg cursor-pointer"
          >
            <HomeIcon className="w-4 h-4 text-indigo-600" />
            <span>Dashboard Overview</span>
          </CommandItem>
          <CommandItem
            value="find lookup order search id"
            onSelect={() => handleSelectSection('order-search')}
            className="rounded-lg cursor-pointer"
          >
            <Search className="w-4 h-4 text-slate-500" />
            <span>Lookup an Order</span>
          </CommandItem>
          <CommandItem
            value="find lookup user search email phone"
            onSelect={() => handleSelectSection('user-search')}
            className="rounded-lg cursor-pointer"
          >
            <Search className="w-4 h-4 text-slate-500" />
            <span>Lookup a Customer</span>
          </CommandItem>
          <CommandItem
            value="user timeline transactions history"
            onSelect={() => handleSelectSection('user-transactions-search')}
            className="rounded-lg cursor-pointer"
          >
            <Clock className="w-4 h-4 text-slate-500" />
            <span>Inspect User Timeline</span>
          </CommandItem>
          <CommandItem
            value="refresh reload sync admin data"
            onSelect={() => {
              onRefresh();
              onOpenChange(false);
            }}
            className="rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-4 h-4 text-slate-500" />
            <span>Refresh All Admin Data</span>
          </CommandItem>
          <CommandItem
            value="switch user dashboard storefront app"
            onSelect={() => {
              onNavigateUserDashboard();
              onOpenChange(false);
            }}
            className="rounded-lg cursor-pointer"
          >
            <ArrowUpRight className="w-4 h-4 text-slate-500" />
            <span>Switch to User Dashboard</span>
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        {ALL_NAV_GROUPS.map((group) => (
          <CommandGroup key={group.id} heading={group.label}>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.id}
                  value={`${item.label} ${item.id} ${item.keywords || ''}`}
                  onSelect={() => handleSelectSection(item.id)}
                  className="rounded-lg cursor-pointer"
                >
                  <Icon className="w-4 h-4 text-slate-500" />
                  <span>{item.label}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
});

AdminCommandPalette.displayName = 'AdminCommandPalette';

export default AdminCommandPalette;
