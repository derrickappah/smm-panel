import React, { memo, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/useDebounce';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { 
  Search, RefreshCw, Filter, CheckCircle2, AlertCircle, Clock, 
  ExternalLink, Copy, Check, X, Package, Tag, ArrowRight, User, 
  Phone, Mail, DollarSign, ShoppingCart, Layers, SlidersHorizontal,
  ChevronDown, AlertTriangle, ShieldCheck, Sparkles, Eye
} from 'lucide-react';
import { toast } from 'sonner';
import { saveOrderStatusHistory } from '@/lib/orderStatusHistory';
import { useUserRole } from '@/hooks/useUserRole';

// Status options mapping
const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending', color: 'bg-amber-100 text-amber-800 border-amber-300' },
  { value: 'in progress', label: 'In Progress', color: 'bg-blue-100 text-blue-800 border-blue-300' },
  { value: 'processing', label: 'Processing', color: 'bg-indigo-100 text-indigo-800 border-indigo-300' },
  { value: 'partial', label: 'Partial', color: 'bg-orange-100 text-orange-800 border-orange-300' },
  { value: 'completed', label: 'Completed', color: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  { value: 'canceled', label: 'Canceled', color: 'bg-rose-100 text-rose-800 border-rose-300' },
  { value: 'refunds', label: 'Refunds Requested', color: 'bg-purple-100 text-purple-800 border-purple-300' },
  { value: 'refunded', label: 'Already Refunded', color: 'bg-gray-100 text-gray-800 border-gray-300' },
  { value: 'submission_failed', label: 'Placement Failed', color: 'bg-red-100 text-red-800 border-red-300' },
];

const getStatusBadge = (status) => {
  const s = String(status || '').toLowerCase();
  const found = STATUS_OPTIONS.find(opt => opt.value === s);
  if (found) return found.color;
  if (s === 'cancelled') return 'bg-rose-100 text-rose-800 border-rose-300';
  return 'bg-gray-100 text-gray-800 border-gray-300';
};

// Autocomplete suggestions query
const fetchSuggestions = async (searchTerm) => {
  if (!searchTerm || searchTerm.trim().length < 2) {
    return { services: [], packages: [] };
  }

  const clean = searchTerm.trim();
  // Try server action endpoint first
  try {
    const sessionRes = await supabase.auth.getSession();
    const token = sessionRes.data.session?.access_token;
    if (token) {
      const response = await fetch('/api/admin/service-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'suggest', q: clean })
      });
      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          return {
            services: result.services || [],
            packages: result.packages || []
          };
        }
      }
    }
  } catch (err) {
    console.warn('Suggest API error, using direct client query:', err);
  }

  // Fallback to direct client queries
  const searchPattern = `%${clean}%`;
  const [servicesRes, packagesRes] = await Promise.all([
    supabase
      .from('services')
      .select('id, name, platform, service_type, enabled, price_per_k, is_combo')
      .ilike('name', searchPattern)
      .limit(15),
    supabase
      .from('promotion_packages')
      .select('id, name, platform, service_type, enabled, price, is_combo')
      .ilike('name', searchPattern)
      .limit(15)
  ]);

  return {
    services: servicesRes.data || [],
    packages: packagesRes.data || []
  };
};

// Fetch orders query
const fetchServiceOrders = async ({ selectedItem, searchTerm, statusFilter }) => {
  if (!selectedItem && (!searchTerm || !searchTerm.trim())) {
    return { orders: [], total: 0, summary: null, searchTimeMs: 0 };
  }

  const startTime = performance.now();

  // Try server action endpoint first
  try {
    const sessionRes = await supabase.auth.getSession();
    const token = sessionRes.data.session?.access_token;
    if (token) {
      const payload = {
        action: 'search',
        statusFilter: statusFilter,
        limit: 250
      };

      if (selectedItem?.type === 'service') {
        payload.serviceId = selectedItem.id;
      } else if (selectedItem?.type === 'package') {
        payload.packageId = selectedItem.id;
      } else if (searchTerm) {
        payload.searchTerm = searchTerm.trim();
      }

      const response = await fetch('/api/admin/service-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const result = await response.json();
        if (result.success) {
          return {
            orders: result.orders || [],
            total: result.total || 0,
            summary: result.summary || null,
            searchTimeMs: result.searchTimeMs || Math.round(performance.now() - startTime)
          };
        }
      }
    }
  } catch (apiError) {
    console.warn('Server action service orders fallback to direct client:', apiError);
  }

  // Fallback to direct Supabase client query
  const selectFields = `
    id, user_id, service_id, promotion_package_id, link, quantity, total_cost, 
    status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, 
    g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, component_provider_order_ids, 
    combo_id, combo_name, combo_item_name, service_name, is_combo,
    created_at, completed_at, refund_status, last_status_check, is_reward,
    services(id, name, platform, service_type, is_combo), 
    promotion_packages(id, name, platform, service_type, is_combo), 
    profiles(id, name, email, phone_number)
  `;

  let query = supabase
    .from('orders')
    .select(selectFields, { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(200);

  if (statusFilter && statusFilter !== 'all') {
    if (statusFilter === 'refunded') {
      query = query.or('status.eq.refunded,refund_status.eq.succeeded');
    } else if (statusFilter === 'canceled') {
      query = query.or('status.eq.canceled,status.eq.cancelled');
    } else if (statusFilter === 'processing') {
      query = query.in('status', ['processing', 'in progress']);
    } else {
      query = query.eq('status', statusFilter);
    }
  }

  if (selectedItem?.type === 'service') {
    query = query.eq('service_id', selectedItem.id);
  } else if (selectedItem?.type === 'package') {
    query = query.eq('promotion_package_id', selectedItem.id);
  } else if (searchTerm) {
    const clean = searchTerm.trim();
    const pattern = `%${clean}%`;
    const [sRes, pRes] = await Promise.all([
      supabase.from('services').select('id').ilike('name', pattern).limit(30),
      supabase.from('promotion_packages').select('id').ilike('name', pattern).limit(30)
    ]);
    const sIds = (sRes.data || []).map(s => s.id);
    const pIds = (pRes.data || []).map(p => p.id);

    const orClauses = [
      `service_name.ilike.${pattern}`,
      `combo_name.ilike.${pattern}`
    ];
    if (sIds.length > 0) orClauses.push(`service_id.in.(${sIds.join(',')})`);
    if (pIds.length > 0) orClauses.push(`promotion_package_id.in.(${pIds.join(',')})`);

    query = query.or(orClauses.join(','));
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const summary = {
    all: count || 0,
    pending: 0,
    processing: 0,
    completed: 0,
    canceled: 0,
    refunded: 0,
    totalRevenue: 0
  };

  if (data && data.length > 0) {
    data.forEach(o => {
      summary.totalRevenue += parseFloat(o.total_cost) || 0;
      const s = String(o.status || '').toLowerCase();
      if (s === 'pending') summary.pending += 1;
      else if (s === 'processing' || s === 'in progress') summary.processing += 1;
      else if (s === 'completed') summary.completed += 1;
      else if (s === 'canceled' || s === 'cancelled') summary.canceled += 1;
      else if (s === 'refunded' || s === 'refunds') summary.refunded += 1;
    });
    summary.totalRevenue = Math.round(summary.totalRevenue * 100) / 100;
  }

  return {
    orders: data || [],
    total: count || (data?.length || 0),
    summary,
    searchTimeMs: Math.round(performance.now() - startTime)
  };
};

const AdminServiceOrders = memo(() => {
  const queryClient = useQueryClient();
  const { data: userRole } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;

  // Search input and selection states
  const [inputValue, setInputValue] = useState('');
  const [selectedItem, setSelectedItem] = useState(null); // { id, name, type: 'service' | 'package', platform }
  const [activeSearchTerm, setActiveSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isAutocompleteOpen, setIsAutocompleteOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  // Bulk selection states
  const [selectedOrderIds, setSelectedOrderIds] = useState(new Set());
  const [bulkTargetStatus, setBulkTargetStatus] = useState('completed');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [rowUpdatingId, setRowUpdatingId] = useState(null);
  const [selectedOrderModal, setSelectedOrderModal] = useState(null);

  const autocompleteRef = useRef(null);
  const debouncedInput = useDebounce(inputValue, 200);

  // Close autocomplete on click outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target)) {
        setIsAutocompleteOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Autocomplete Suggestions Query
  const {
    data: suggestions = { services: [], packages: [] },
    isFetching: isFetchingSuggestions
  } = useQuery({
    queryKey: ['admin', 'service-orders-suggestions', debouncedInput],
    queryFn: () => fetchSuggestions(debouncedInput),
    enabled: isAdmin && isAutocompleteOpen && debouncedInput.trim().length >= 2,
    staleTime: 30 * 1000
  });

  // Main Orders Query
  const {
    data: searchResult = { orders: [], total: 0, summary: null, searchTimeMs: 0 },
    isLoading,
    isFetching,
    refetch
  } = useQuery({
    queryKey: ['admin', 'service-orders-list', { selectedItem, activeSearchTerm, statusFilter }],
    queryFn: () => fetchServiceOrders({ selectedItem, searchTerm: activeSearchTerm, statusFilter }),
    enabled: isAdmin && (!!selectedItem || !!activeSearchTerm.trim()),
    staleTime: 30 * 1000
  });

  const orders = searchResult.orders || [];
  const summary = searchResult.summary;

  // Handle selecting an autocomplete suggestion
  const handleSelectSuggestion = (item, type) => {
    const selected = {
      id: item.id,
      name: item.name,
      type: type, // 'service' or 'package'
      platform: item.platform,
      price: item.price_per_k || item.price
    };
    setSelectedItem(selected);
    setInputValue(item.name);
    setActiveSearchTerm(item.name);
    setIsAutocompleteOpen(false);
    setSelectedOrderIds(new Set());
  };

  // Handle free-text submit (Enter or click Search)
  const handleSearchSubmit = (e) => {
    if (e) e.preventDefault();
    if (!inputValue.trim()) return;

    // If input changed from selected item, clear exact ID selection and do free-text search
    if (selectedItem && selectedItem.name !== inputValue) {
      setSelectedItem(null);
    }
    setActiveSearchTerm(inputValue.trim());
    setIsAutocompleteOpen(false);
    setSelectedOrderIds(new Set());
  };

  const handleClear = () => {
    setInputValue('');
    setSelectedItem(null);
    setActiveSearchTerm('');
    setSelectedOrderIds(new Set());
    setIsAutocompleteOpen(false);
  };

  const copyToClipboard = (text, label) => {
    navigator.clipboard.writeText(text);
    setCopiedId(text);
    toast.success(`Copied ${label} to clipboard`);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Single Order Status Change Handler
  const handleSingleStatusUpdate = async (orderId, newStatus) => {
    setRowUpdatingId(orderId);
    const targetOrder = orders.find(o => o.id === orderId);
    const previousStatus = targetOrder?.status;

    try {
      // 1. Try server endpoint
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token;
      let handledViaServer = false;

      if (token) {
        const response = await fetch('/api/admin/service-orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            action: 'update_status',
            orderId,
            status: newStatus
          })
        });
        if (response.ok) {
          handledViaServer = true;
        }
      }

      // 2. Direct client fallback if server endpoint not used
      if (!handledViaServer) {
        const updates = {
          status: newStatus,
          updated_at: new Date().toISOString()
        };
        if (newStatus === 'completed') {
          updates.completed_at = new Date().toISOString();
        }

        const { error: updateError } = await supabase
          .from('orders')
          .update(updates)
          .eq('id', orderId);

        if (updateError) throw updateError;

        // Save status history
        const { data: { session } } = await supabase.auth.getSession();
        await saveOrderStatusHistory(
          orderId,
          newStatus,
          'manual_admin_service_orders',
          null,
          previousStatus,
          session?.user?.id || null
        );
      }

      toast.success(`Order status updated to "${newStatus}"`);
      // Invalidate queries so lists refresh
      queryClient.invalidateQueries({ queryKey: ['admin', 'service-orders-list'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
    } catch (err) {
      console.error('Failed to update status:', err);
      toast.error(`Failed to update status: ${err.message}`);
    } finally {
      setRowUpdatingId(null);
    }
  };

  // Bulk Status Update Handler
  const handleBulkStatusUpdate = async () => {
    if (selectedOrderIds.size === 0) return;
    if (!confirm(`Are you sure you want to change ${selectedOrderIds.size} orders to "${bulkTargetStatus}"?`)) {
      return;
    }

    setIsUpdatingStatus(true);
    const orderIds = Array.from(selectedOrderIds);

    try {
      // 1. Try server endpoint
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token;
      let handledViaServer = false;

      if (token) {
        const response = await fetch('/api/admin/service-orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            action: 'update_status',
            orderIds,
            status: bulkTargetStatus
          })
        });
        if (response.ok) {
          handledViaServer = true;
        }
      }

      // 2. Fallback to direct supabase client update
      if (!handledViaServer) {
        const updates = {
          status: bulkTargetStatus,
          updated_at: new Date().toISOString()
        };
        if (bulkTargetStatus === 'completed') {
          updates.completed_at = new Date().toISOString();
        }

        const { error } = await supabase
          .from('orders')
          .update(updates)
          .in('id', orderIds);

        if (error) throw error;

        // Log history entries in background
        const { data: { session } } = await supabase.auth.getSession();
        const historyEntries = orderIds.map(id => ({
          order_id: id,
          status: bulkTargetStatus,
          source: 'manual_bulk_admin_service_orders',
          changed_by: session?.user?.id || null,
          created_at: new Date().toISOString()
        }));
        try {
          await supabase.from('order_status_history').insert(historyEntries);
        } catch (e) {
          console.warn(e);
        }
      }

      toast.success(`Successfully updated ${orderIds.length} orders to "${bulkTargetStatus}"`);
      setSelectedOrderIds(new Set());
      queryClient.invalidateQueries({ queryKey: ['admin', 'service-orders-list'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
    } catch (err) {
      console.error('Bulk update error:', err);
      toast.error(`Bulk update failed: ${err.message}`);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Toggle single row selection
  const toggleSelectOrder = (id) => {
    setSelectedOrderIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Toggle select all visible orders
  const toggleSelectAll = () => {
    if (selectedOrderIds.size === orders.length && orders.length > 0) {
      setSelectedOrderIds(new Set());
    } else {
      setSelectedOrderIds(new Set(orders.map(o => o.id)));
    }
  };

  const isAllSelected = orders.length > 0 && selectedOrderIds.size === orders.length;

  return (
    <div className="space-y-6 pb-24">
      {/* Top Header Card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Package className="w-6 h-6 text-indigo-600" />
              Service Order Manager
            </h2>
            <p className="text-sm text-gray-500">
              Search by service or promo package name to inspect all placed orders and modify their statuses.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching || (!selectedItem && !activeSearchTerm)}
              className="text-gray-700 hover:text-indigo-600 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Search & Autocomplete Input */}
        <div className="relative" ref={autocompleteRef}>
          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-indigo-500 w-5 h-5" />
              <Input
                type="text"
                placeholder="Type a service or promo package name (e.g. Instagram Followers, TikTok Likes)..."
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  setIsAutocompleteOpen(true);
                }}
                onFocus={() => {
                  if (inputValue.trim().length >= 2) setIsAutocompleteOpen(true);
                }}
                className="pl-12 pr-10 h-14 text-base border-2 border-indigo-100 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 rounded-xl shadow-inner font-medium text-gray-900"
              />
              {inputValue && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-1 rounded-full hover:bg-gray-100"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <Button
              type="submit"
              disabled={isFetching || !inputValue.trim()}
              className="h-14 px-8 text-base font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md hover:shadow-indigo-200 transition-all flex items-center justify-center gap-2"
            >
              {isFetching ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Search className="w-5 h-5" />
                  <span>Get Orders</span>
                </>
              )}
            </Button>
          </form>

          {/* Autocomplete Dropdown Popup */}
          {isAutocompleteOpen && debouncedInput.trim().length >= 2 && (
            <div className="absolute z-50 left-0 right-0 mt-2 bg-white rounded-xl shadow-2xl border border-gray-200 max-h-96 overflow-y-auto divide-y divide-gray-100">
              {isFetchingSuggestions ? (
                <div className="p-4 text-center text-sm text-gray-500 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
                  Searching services & promo packages...
                </div>
              ) : (suggestions.services.length === 0 && suggestions.packages.length === 0) ? (
                <div className="p-4 text-center text-sm text-gray-500">
                  No services or promo packages match "{debouncedInput}".
                  <button
                    type="button"
                    onClick={handleSearchSubmit}
                    className="block mx-auto mt-2 text-indigo-600 hover:underline font-medium text-xs"
                  >
                    Search order history directly for "{debouncedInput}" &rarr;
                  </button>
                </div>
              ) : (
                <>
                  {/* Standard Services */}
                  {suggestions.services.length > 0 && (
                    <div className="p-2">
                      <div className="px-3 py-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5 text-indigo-500" />
                        Services ({suggestions.services.length})
                      </div>
                      <div className="space-y-1">
                        {suggestions.services.map((srv) => (
                          <button
                            key={srv.id}
                            type="button"
                            onClick={() => handleSelectSuggestion(srv, 'service')}
                            className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-indigo-50 transition-colors flex items-center justify-between group"
                          >
                            <div className="flex-1 min-w-0 pr-2">
                              <p className="text-sm font-semibold text-gray-900 group-hover:text-indigo-700 truncate">
                                {srv.name}
                              </p>
                              <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                                <span className="capitalize font-medium text-indigo-600">{srv.platform || 'General'}</span>
                                <span>&bull;</span>
                                <span>{srv.service_type || 'Standard'}</span>
                                {srv.is_combo && (
                                  <>
                                    <span>&bull;</span>
                                    <span className="text-amber-600 font-semibold">Combo</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <span className="text-xs font-bold text-gray-900">
                                {srv.price_per_k ? `GHS ${parseFloat(srv.price_per_k).toFixed(2)} /1k` : ''}
                              </span>
                              <div className="text-[10px] text-gray-400">
                                {srv.enabled !== false ? (
                                  <span className="text-emerald-600 font-medium">Active</span>
                                ) : (
                                  <span className="text-rose-500 font-medium">Disabled</span>
                                )}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Promotion Packages */}
                  {suggestions.packages.length > 0 && (
                    <div className="p-2 bg-gradient-to-b from-purple-50/20 to-transparent">
                      <div className="px-3 py-1.5 text-xs font-semibold text-purple-700 uppercase tracking-wider flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-purple-600" />
                        Promotion Packages ({suggestions.packages.length})
                      </div>
                      <div className="space-y-1">
                        {suggestions.packages.map((pkg) => (
                          <button
                            key={pkg.id}
                            type="button"
                            onClick={() => handleSelectSuggestion(pkg, 'package')}
                            className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-purple-50 transition-colors flex items-center justify-between group"
                          >
                            <div className="flex-1 min-w-0 pr-2">
                              <p className="text-sm font-semibold text-gray-900 group-hover:text-purple-700 truncate">
                                {pkg.name}
                              </p>
                              <div className="flex items-center gap-2 mt-0.5 text-xs text-gray-500">
                                <span className="capitalize font-medium text-purple-600">{pkg.platform || 'Promo'}</span>
                                <span>&bull;</span>
                                <span>Package</span>
                              </div>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <span className="text-xs font-bold text-purple-900">
                                {pkg.price ? `GHS ${parseFloat(pkg.price).toFixed(2)}` : ''}
                              </span>
                              <div className="text-[10px] text-gray-400">
                                {pkg.enabled !== false ? (
                                  <span className="text-emerald-600 font-medium">Active</span>
                                ) : (
                                  <span className="text-rose-500 font-medium">Disabled</span>
                                )}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Currently Selected Service Pill */}
        {selectedItem && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Active Target:</span>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded-lg text-sm text-indigo-900 font-medium">
              {selectedItem.type === 'service' ? (
                <Package className="w-4 h-4 text-indigo-600" />
              ) : (
                <Tag className="w-4 h-4 text-purple-600" />
              )}
              <span className="font-semibold">{selectedItem.name}</span>
              <span className="text-xs text-indigo-500 bg-white px-2 py-0.5 rounded border border-indigo-100 uppercase font-mono">
                {selectedItem.type}
              </span>
              <button
                type="button"
                onClick={handleClear}
                className="text-indigo-400 hover:text-indigo-700 ml-1 p-0.5 rounded-full hover:bg-indigo-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-gray-500">Total Orders</div>
            <div className="text-2xl font-bold text-gray-900 mt-1">{summary.all}</div>
            <div className="text-[11px] text-gray-400 mt-0.5">Matched search</div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-gray-500">Total Revenue</div>
            <div className="text-2xl font-bold text-indigo-600 mt-1">GHS {summary.totalRevenue}</div>
            <div className="text-[11px] text-gray-400 mt-0.5">From orders</div>
          </div>

          <div className="bg-white border border-amber-200 bg-amber-50/40 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-amber-700">Pending</div>
            <div className="text-2xl font-bold text-amber-800 mt-1">{summary.pending}</div>
            <div className="text-[11px] text-amber-600 mt-0.5">Awaiting start</div>
          </div>

          <div className="bg-white border border-blue-200 bg-blue-50/40 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-blue-700">In Progress</div>
            <div className="text-2xl font-bold text-blue-800 mt-1">{summary.processing}</div>
            <div className="text-[11px] text-blue-600 mt-0.5">Processing</div>
          </div>

          <div className="bg-white border border-emerald-200 bg-emerald-50/40 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-emerald-700">Completed</div>
            <div className="text-2xl font-bold text-emerald-800 mt-1">{summary.completed}</div>
            <div className="text-[11px] text-emerald-600 mt-0.5">Fulfilled</div>
          </div>

          <div className="bg-white border border-rose-200 bg-rose-50/40 rounded-xl p-3.5 shadow-sm">
            <div className="text-xs font-medium text-rose-700">Canceled/Refunded</div>
            <div className="text-2xl font-bold text-rose-800 mt-1">{summary.canceled + summary.refunded}</div>
            <div className="text-[11px] text-rose-600 mt-0.5">Unfulfilled</div>
          </div>
        </div>
      )}

      {/* Status Filter Chips */}
      {(selectedItem || activeSearchTerm) && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-gray-200 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider mr-1">Filter Status:</span>
            {[
              { id: 'all', label: 'All', count: summary?.all },
              { id: 'pending', label: 'Pending', count: summary?.pending },
              { id: 'processing', label: 'In Progress / Processing', count: summary?.processing },
              { id: 'completed', label: 'Completed', count: summary?.completed },
              { id: 'canceled', label: 'Canceled', count: summary?.canceled },
              { id: 'refunded', label: 'Refunded', count: summary?.refunded }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setSelectedOrderIds(new Set());
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                  statusFilter === tab.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    statusFilter === tab.id ? 'bg-indigo-800 text-white' : 'bg-gray-200 text-gray-700'
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="text-xs text-gray-500 font-medium">
            Found {searchResult.total} orders {searchResult.searchTimeMs ? `(${searchResult.searchTimeMs}ms)` : ''}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {!selectedItem && !activeSearchTerm ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-2xl mx-auto flex items-center justify-center">
            <Package className="w-8 h-8" />
          </div>
          <div className="max-w-md mx-auto space-y-2">
            <h3 className="text-lg font-bold text-gray-900">Search Orders by Service Name</h3>
            <p className="text-sm text-gray-500">
              Type any service name or promo package name above to pull up all customer orders placed for it, inspect details, and update statuses.
            </p>
          </div>
          <div className="pt-4 flex flex-wrap justify-center gap-2 max-w-xl mx-auto">
            {['Instagram Followers', 'TikTok Followers', 'YouTube Views', 'Telegram Members', 'Facebook Likes'].map(term => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setInputValue(term);
                  setActiveSearchTerm(term);
                }}
                className="text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-full font-medium transition-colors"
              >
                + {term}
              </button>
            ))}
          </div>
        </div>
      ) : isLoading ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-indigo-600 animate-spin mx-auto" />
          <p className="text-sm font-medium text-gray-600">Retrieving orders for this service...</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
          <h3 className="text-base font-bold text-gray-900">No Orders Found</h3>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            No orders were found matching {selectedItem ? `"${selectedItem.name}"` : `"${activeSearchTerm}"`} with the current status filter "{statusFilter}".
          </p>
          {statusFilter !== 'all' && (
            <Button variant="outline" size="sm" onClick={() => setStatusFilter('all')}>
              Clear status filter
            </Button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          {/* Table Header & Selection Action Summary */}
          <div className="p-4 bg-gray-50/70 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={isAllSelected}
                  onCheckedChange={toggleSelectAll}
                  aria-label="Select all orders"
                />
                <span className="text-xs font-semibold text-gray-700">
                  {selectedOrderIds.size > 0 
                    ? `${selectedOrderIds.size} of ${orders.length} selected` 
                    : `Select All (${orders.length})`}
                </span>
              </div>
            </div>

            {selectedOrderIds.size > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedOrderIds(new Set())}
                  className="text-xs text-gray-500 hover:text-gray-800"
                >
                  Deselect all
                </Button>
              </div>
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-700">
              <thead className="bg-gray-100/70 text-gray-600 uppercase font-bold text-[11px] tracking-wider border-b border-gray-200">
                <tr>
                  <th className="py-3 px-4 w-10 text-center">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="py-3 px-4">Order ID & Date</th>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Service Details</th>
                  <th className="py-3 px-4">Link / URL</th>
                  <th className="py-3 px-4 text-right">Qty & Cost</th>
                  <th className="py-3 px-4 text-center">Current Status</th>
                  <th className="py-3 px-4 text-center min-w-[170px]">Change Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {orders.map((order) => {
                  const isSelected = selectedOrderIds.has(order.id);
                  const isRowUpdating = rowUpdatingId === order.id;
                  const serviceName = order.services?.name || order.promotion_packages?.name || order.service_name || order.combo_name || 'Service Order';
                  const platform = order.services?.platform || order.promotion_packages?.platform || 'General';

                  return (
                    <tr
                      key={order.id}
                      className={`hover:bg-indigo-50/30 transition-colors ${
                        isSelected ? 'bg-indigo-50/60' : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-3 px-4 text-center">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => toggleSelectOrder(order.id)}
                          aria-label={`Select order ${order.id}`}
                        />
                      </td>

                      {/* Order ID & Date */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 font-mono font-bold text-gray-900">
                          <span>{order.id.substring(0, 8)}...</span>
                          <button
                            type="button"
                            onClick={() => copyToClipboard(order.id, 'Order ID')}
                            className="text-gray-400 hover:text-indigo-600 p-0.5 rounded"
                            title="Copy full UUID"
                          >
                            {copiedId === order.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                        <div className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3 text-gray-400" />
                          <span>{new Date(order.created_at).toLocaleDateString()} {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </td>

                      {/* User */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-gray-900 truncate max-w-[150px]">
                          {order.profiles?.name || 'Customer'}
                        </div>
                        <div className="text-[11px] text-gray-500 truncate max-w-[150px]">
                          {order.profiles?.email || 'No email'}
                        </div>
                        {order.profiles?.phone_number && (
                          <div className="text-[10px] text-gray-400 font-mono">
                            {order.profiles.phone_number}
                          </div>
                        )}
                      </td>

                      {/* Service Details */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-gray-900 max-w-[220px] truncate" title={serviceName}>
                          {serviceName}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="capitalize px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 text-[10px] font-medium">
                            {platform}
                          </span>
                          {order.promotion_package_id && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 text-[10px] font-bold">
                              PROMO
                            </span>
                          )}
                          {order.is_combo && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold">
                              COMBO
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Link */}
                      <td className="py-3 px-4">
                        {order.link ? (
                          <div className="flex items-center gap-1.5">
                            <span className="truncate max-w-[140px] text-blue-600 font-mono text-[11px]" title={order.link}>
                              {order.link}
                            </span>
                            <a
                              href={order.link.startsWith('http') ? order.link : `https://${order.link}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-gray-400 hover:text-blue-600"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(order.link, 'Order Link')}
                              className="text-gray-400 hover:text-indigo-600"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-gray-400 italic">No link</span>
                        )}
                      </td>

                      {/* Quantity & Cost */}
                      <td className="py-3 px-4 text-right">
                        <div className="font-mono font-bold text-gray-900">
                          {order.quantity?.toLocaleString() || '-'}
                        </div>
                        <div className="text-[11px] font-semibold text-indigo-600">
                          GHS {order.total_cost ? parseFloat(order.total_cost).toFixed(2) : '0.00'}
                        </div>
                      </td>

                      {/* Current Status Badge */}
                      <td className="py-3 px-4 text-center">
                        <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${getStatusBadge(order.status)}`}>
                          {order.status || 'pending'}
                        </span>
                      </td>

                      {/* Inline Status Dropdown */}
                      <td className="py-3 px-4 text-center">
                        <div className="relative inline-block w-full">
                          <Select
                            value={order.status || 'pending'}
                            onValueChange={(val) => handleSingleStatusUpdate(order.id, val)}
                            disabled={isRowUpdating}
                          >
                            <SelectTrigger className="w-full text-xs h-9 bg-white border border-gray-300 font-medium">
                              {isRowUpdating ? (
                                <div className="flex items-center gap-1.5 text-indigo-600 mx-auto">
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  <span>Saving...</span>
                                </div>
                              ) : (
                                <SelectValue placeholder="Change status" />
                              )}
                            </SelectTrigger>
                            <SelectContent>
                              {STATUS_OPTIONS.map(opt => (
                                <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Layout */}
          <div className="md:hidden divide-y divide-gray-200">
            {orders.map((order) => {
              const isSelected = selectedOrderIds.has(order.id);
              const isRowUpdating = rowUpdatingId === order.id;
              const serviceName = order.services?.name || order.promotion_packages?.name || order.service_name || order.combo_name || 'Service Order';

              return (
                <div key={order.id} className={`p-4 space-y-3 ${isSelected ? 'bg-indigo-50/50' : 'bg-white'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelectOrder(order.id)}
                        aria-label={`Select order ${order.id}`}
                      />
                      <div>
                        <div className="font-mono font-bold text-xs text-gray-900 flex items-center gap-1">
                          <span>#{order.id.substring(0, 8)}</span>
                          <button
                            type="button"
                            onClick={() => copyToClipboard(order.id, 'Order ID')}
                            className="text-gray-400 hover:text-indigo-600"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="text-[10px] text-gray-400">
                          {new Date(order.created_at).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${getStatusBadge(order.status)}`}>
                      {order.status || 'pending'}
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-gray-900">{serviceName}</p>
                    <p className="text-[11px] text-gray-500">Customer: {order.profiles?.name || order.profiles?.email || 'N/A'}</p>
                  </div>

                  {/* Order Target Link on Mobile */}
                  <div className="p-2.5 bg-gray-50 rounded-lg border border-gray-200/80 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        Link / Target
                      </span>
                      {order.link && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => copyToClipboard(order.link, 'Order Link')}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800 bg-white px-2 py-0.5 rounded border border-indigo-200 active:scale-95 transition-transform"
                          >
                            {copiedId === order.link ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span className="text-emerald-700 font-semibold">Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy Link</span>
                              </>
                            )}
                          </button>
                          <a
                            href={order.link.startsWith('http') ? order.link : `https://${order.link}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 text-gray-500 hover:text-indigo-600 rounded bg-white border border-gray-200 active:scale-95"
                            title="Open link in new tab"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                    {order.link ? (
                      <p className="text-xs font-mono text-gray-800 break-all select-all">
                        {order.link}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-400 italic">No link provided</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1 border-t border-gray-100">
                    <span className="text-gray-500">Qty: <strong className="text-gray-800">{order.quantity}</strong></span>
                    <span className="font-bold text-indigo-600">GHS {parseFloat(order.total_cost || 0).toFixed(2)}</span>
                  </div>

                  <div className="pt-1">
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1">
                      Change Status:
                    </label>
                    <Select
                      value={order.status || 'pending'}
                      onValueChange={(val) => handleSingleStatusUpdate(order.id, val)}
                      disabled={isRowUpdating}
                    >
                      <SelectTrigger className="w-full text-xs h-9 bg-gray-50 border-gray-300">
                        {isRowUpdating ? 'Updating...' : <SelectValue placeholder="Select status" />}
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_OPTIONS.map(opt => (
                          <SelectItem key={opt.value} value={opt.value} className="text-xs">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Floating Bulk Action Bar */}
      {selectedOrderIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-gray-900 text-white rounded-2xl p-4 shadow-2xl border border-gray-700 flex flex-col sm:flex-row items-center gap-4 max-w-xl w-[92%] animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="flex items-center gap-2">
            <span className="bg-indigo-600 text-white font-bold text-xs px-2.5 py-1 rounded-full">
              {selectedOrderIds.size}
            </span>
            <span className="text-sm font-semibold">orders selected</span>
          </div>

          <div className="flex-1 flex items-center gap-2 w-full sm:w-auto">
            <div className="flex-1 sm:w-48">
              <Select value={bulkTargetStatus} onValueChange={setBulkTargetStatus}>
                <SelectTrigger className="bg-gray-800 border-gray-700 text-white text-xs h-10 font-medium">
                  <SelectValue placeholder="Target status" />
                </SelectTrigger>
                <SelectContent className="bg-gray-900 border-gray-700 text-white">
                  {STATUS_OPTIONS.map(opt => (
                    <SelectItem key={opt.value} value={opt.value} className="text-xs text-white hover:bg-gray-800">
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button
              type="button"
              onClick={handleBulkStatusUpdate}
              disabled={isUpdatingStatus}
              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold h-10 px-4 rounded-lg shadow-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              {isUpdatingStatus ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Updating...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Update All</span>
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedOrderIds(new Set())}
              className="text-gray-400 hover:text-white text-xs h-10 px-2"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});

AdminServiceOrders.displayName = 'AdminServiceOrders';

export default AdminServiceOrders;
