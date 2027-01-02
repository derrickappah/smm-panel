import React, { memo, useState, useEffect, useMemo, useCallback } from 'react';
import {
  useAdminPromotionPackages,
  useCreatePromotionPackage,
  useUpdatePromotionPackage,
  useDeletePromotionPackage,
  useReorderPromotionPackages,
} from '@/hooks/useAdminPromotionPackages';
import { useDebounce } from '@/hooks/useDebounce';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, RefreshCw, Edit, Trash2, Power, PowerOff, Tag, GripVertical, Send, Laptop, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { getPackageBuyUrl, copyToClipboard } from '@/lib/serviceLinks';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { getDynamicProviders } from '@/lib/dynamicProviders';
import { Switch } from '@/components/ui/switch';
import PostOrderVideoConfigCard from '@/components/admin/PostOrderVideoConfigCard';
import AutoCompleteConfigCard from '@/components/admin/AutoCompleteConfigCard';
import {
  applyPostOrderVideoChange,
  hasExternalProviderConfigured,
  normalizeAutoCompleteFields,
} from '@/lib/autoCompleteConfig';
import {
  formatQuantityCompact,
  formatQuantityRangeFull,
  hasVariableQuantityRange,
  normalizePackageQuantityFields,
} from '@/lib/packageQuantityRange';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const normalizeComboPackages = (comboPackageIds) => {
  if (!Array.isArray(comboPackageIds)) return [];
  return comboPackageIds.map(item => {
    if (typeof item === 'string') {
      return { id: item, combo_price: null };
    }
    if (item && typeof item === 'object' && item.id) {
      return { id: item.id, combo_price: item.combo_price ?? null };
    }
    return null;
  }).filter(Boolean);
};

const PackageQuantityRangeField = ({ formState, setFormState }) => {
  const isVariable = Boolean(formState.has_variable_quantity);
  const previewRecord = {
    quantity: formState.quantity,
    quantity_max: isVariable ? formState.quantity_max : null,
  };

  return (
    <div className="p-3 border border-purple-200 rounded-lg bg-purple-50/40 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label className="text-sm font-semibold text-purple-950">
            Variable Result Range
          </Label>
          <p className="text-xs text-purple-700">
            Enable when delivery varies (e.g., 1,000 - 4,000 for fixed price). Base/Min quantity is recorded on placed orders.
          </p>
        </div>
        <Switch
          checked={isVariable}
          onCheckedChange={(checked) =>
            setFormState((prev) => ({
              ...prev,
              has_variable_quantity: Boolean(checked),
              quantity_max: checked ? prev.quantity_max || '' : '',
            }))
          }
          aria-label="Toggle Variable Result Range"
        />
      </div>

      <div className={isVariable ? 'grid sm:grid-cols-2 gap-3' : ''}>
        <div>
          <Label>{isVariable ? 'Min Quantity (Base)' : 'Quantity (Fixed)'}</Label>
          <Input
            type="number"
            min="1"
            placeholder="1000"
            value={formState.quantity}
            onChange={(e) => setFormState((prev) => ({ ...prev, quantity: e.target.value }))}
            className="bg-white mt-1"
            required
          />
        </div>
        {isVariable && (
          <div>
            <Label>Max Quantity (Estimated Upper Bound)</Label>
            <Input
              type="number"
              min="2"
              placeholder="4000"
              value={formState.quantity_max ?? ''}
              onChange={(e) => setFormState((prev) => ({ ...prev, quantity_max: e.target.value }))}
              className="bg-white mt-1"
              required
            />
          </div>
        )}
      </div>

      {isVariable && Number(formState.quantity) > 0 && Number(formState.quantity_max) > Number(formState.quantity) && (
        <p className="text-xs font-medium text-purple-800">
          Customer preview: <span className="font-semibold">{formatQuantityCompact(previewRecord)}</span> cards •{' '}
          <span className="font-semibold">{formatQuantityRangeFull(previewRecord, undefined, { estimatedLabel: true })}</span> order view
        </p>
      )}
    </div>
  );
};

// Sortable Promotion Package Item Component
const SortablePromotionPackageItem = memo(({
  pkg,
  editingPackage,
  setEditingPackage,
  handleTogglePackage,
  handleToggleTelegram,
  handleDeletePackage,
  handleUpdatePackage,
  packages,
  dynamicProviders,
  isUpdating,
  isDeleting,
  formatQuantity,
  isDragDisabled = false
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: pkg.id, disabled: isDragDisabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 20 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`p-4 rounded-xl transition-all ${
        pkg.enabled === false
          ? 'bg-gray-100/50 border-2 border-gray-300 opacity-75'
          : 'bg-white/50 border-2 border-purple-200'
      } ${isDragging ? 'cursor-grabbing shadow-xl ring-2 ring-purple-400' : ''}`}
    >
      {editingPackage?.id === pkg.id ? (
        <PackageEditForm
          pkg={pkg}
          packages={packages}
          dynamicProviders={dynamicProviders}
          onSave={(updates) => handleUpdatePackage(pkg.id, updates)}
          onCancel={() => setEditingPackage(null)}
        />
      ) : (
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-start gap-3 flex-1">
            <button
              type="button"
              {...(!isDragDisabled ? attributes : {})}
              {...(!isDragDisabled ? listeners : {})}
              disabled={isDragDisabled}
              className={`mt-1 transition-colors touch-none p-0.5 rounded ${
                isDragDisabled
                  ? 'text-gray-300 cursor-not-allowed'
                  : 'cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-700'
              }`}
              title={isDragDisabled ? 'Clear search to reorder' : 'Drag to reorder package'}
              aria-label={isDragDisabled ? 'Reordering disabled during search' : 'Drag to reorder package'}
            >
              <GripVertical className="w-5 h-5" />
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <h3 className="text-lg font-semibold text-gray-900">{pkg.name}</h3>
                {pkg.send_to_telegram && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-100 text-sky-700 text-xs font-medium rounded-full border border-sky-300">
                    <Send className="w-3 h-3" />
                    Telegram Bot
                  </span>
                )}
                {pkg.send_to_pc && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 text-xs font-medium rounded-full border border-indigo-300">
                    <Laptop className="w-3 h-3" />
                    Send to PC
                  </span>
                )}
                {pkg.is_combo && (
                  <span className="px-2 py-1 text-xs font-medium bg-indigo-100 text-indigo-700 rounded">
                    Combo
                  </span>
                )}
                {pkg.enabled === false && (
                  <span className="px-2 py-1 text-xs font-medium bg-gray-200 text-gray-700 rounded">
                    Disabled
                  </span>
                )}
              </div>
              <div className="space-y-1 text-sm text-gray-600">
                <p><span className="font-medium">Platform:</span> {pkg.platform}</p>
                <p><span className="font-medium">Service Type:</span> {pkg.service_type}</p>
                {pkg.is_combo && pkg.combo_package_ids && (
                  <p className="text-indigo-600 font-medium">
                    Includes {pkg.combo_package_ids.length} package{pkg.combo_package_ids.length !== 1 ? 's' : ''}
                  </p>
                )}
                <p>
                  <span className="font-medium">Quantity:</span>{' '}
                  {formatQuantityCompact(pkg)} ({formatQuantityRangeFull(pkg, undefined, { estimatedLabel: true })})
                </p>
                <p><span className="font-medium">Price:</span> {pkg.price} GHS</p>
                {pkg.description && (
                  <div className="flex gap-1">
                    <span className="font-medium whitespace-nowrap">Description:</span>
                    <span className="line-clamp-2 break-words text-gray-600">{pkg.description}</span>
                  </div>
                )}
                {pkg.smmgen_service_id && <p><span className="font-medium">SMMGen ID:</span> {pkg.smmgen_service_id}</p>}
                {pkg.smmcost_service_id && <p><span className="font-medium">SMMCost ID:</span> {pkg.smmcost_service_id}</p>}
                {pkg.jbsmmpanel_service_id && <p><span className="font-medium">JB SMM ID:</span> {pkg.jbsmmpanel_service_id}</p>}
                {pkg.worldofsmm_service_id && <p><span className="font-medium">WorldOfSMM ID:</span> {pkg.worldofsmm_service_id}</p>}
                {pkg.g1618_service_id && <p><span className="font-medium">G1618 ID:</span> {pkg.g1618_service_id}</p>}
                {pkg.oldsmm_service_id && <p><span className="font-medium">OldSMM ID:</span> {pkg.oldsmm_service_id}</p>}
                {pkg.apiowner_service_id && <p><span className="font-medium">ApiOwner ID:</span> {pkg.apiowner_service_id}</p>}
                {pkg.tiksta_service_id && <p><span className="font-medium">Tiksta ID:</span> {pkg.tiksta_service_id}</p>}
                {pkg.smmraja_service_id && <p><span className="font-medium">SMM Raja ID:</span> {pkg.smmraja_service_id}</p>}
                {pkg.smmtake_service_id && <p><span className="font-medium">SMM Take ID:</span> {pkg.smmtake_service_id}</p>}
                {pkg.quickmedia_service_id && <p><span className="font-medium">QuickMedia ID:</span> {pkg.quickmedia_service_id}</p>}
                {pkg.custom_provider_service_ids && Object.entries(pkg.custom_provider_service_ids).map(([slug, id]) => {
                  if (!id) return null;
                  const prov = dynamicProviders.find(p => p.slug === slug);
                  const name = prov ? prov.name : slug;
                  return <p key={slug}><span className="font-medium">{name} ID:</span> {id}</p>;
                })}
                {pkg.url_type && (
                  <p>
                    <span className="font-medium">URL Type:</span>{' '}
                    <span className="px-2 py-0.5 text-xs font-semibold rounded bg-blue-100 text-blue-800 uppercase">
                      {pkg.url_type}
                    </span>
                  </p>
                )}
                <p><span className="font-medium">Display Order:</span> {pkg.display_order}</p>
              </div>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button
              onClick={() => handleToggleTelegram && handleToggleTelegram(pkg.id, pkg.send_to_telegram === true)}
              variant={pkg.send_to_telegram === true ? "default" : "outline"}
              size="sm"
              className={pkg.send_to_telegram === true ? "bg-sky-600 hover:bg-sky-700 text-white" : "text-gray-600 hover:text-sky-600"}
              title={pkg.send_to_telegram === true ? "Disable Telegram routing" : "Route package orders to Telegram bot"}
              disabled={isUpdating}
            >
              <Send className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => handleTogglePC && handleTogglePC(pkg.id, pkg.send_to_pc === true)}
              variant={pkg.send_to_pc === true ? "default" : "outline"}
              size="sm"
              className={pkg.send_to_pc === true ? "bg-indigo-600 hover:bg-indigo-700 text-white" : "text-gray-600 hover:text-indigo-600"}
              title={pkg.send_to_pc === true ? "Disable PC automation routing" : "Route package orders to PC automation"}
              disabled={isUpdating}
            >
              <Laptop className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => handleTogglePackage(pkg.id, pkg.enabled === true)}
              variant={pkg.enabled === true ? "outline" : "default"}
              size="sm"
              className={pkg.enabled === true ? "" : "bg-green-600 hover:bg-green-700 text-white"}
              title={pkg.enabled === true ? "Disable package" : "Enable package"}
              disabled={isUpdating}
            >
              {pkg.enabled === true ? (
                <PowerOff className="w-4 h-4" />
              ) : (
                <Power className="w-4 h-4" />
              )}
            </Button>
            <Button
              onClick={async () => {
                const ok = await copyToClipboard(getPackageBuyUrl(pkg.id));
                if (ok) {
                  toast.success('Direct package link copied!');
                } else {
                  toast.error('Failed to copy link');
                }
              }}
              variant="outline"
              size="sm"
              title="Copy direct buy link"
            >
              <Link2 className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => setEditingPackage(pkg)}
              variant="outline"
              size="sm"
            >
              <Edit className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => handleDeletePackage(pkg.id)}
              variant="destructive"
              size="sm"
              disabled={isDeleting}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});
SortablePromotionPackageItem.displayName = 'SortablePromotionPackageItem';

const AdminPromotionPackages = memo(() => {
  const queryClient = useQueryClient();
  const { data: packages = [], isLoading, error, refetch } = useAdminPromotionPackages();
  const createPackage = useCreatePromotionPackage();
  const updatePackage = useUpdatePromotionPackage();
  const deletePackage = useDeletePromotionPackage();
  const reorderPackages = useReorderPromotionPackages();

  const { data: dynamicProviders = [] } = useQuery({
    queryKey: ['admin', 'dynamic-providers-active'],
    queryFn: async () => {
      const list = await getDynamicProviders();
      return (list || []).filter(p => p.status === 'active');
    },
    staleTime: 60000
  });

  const [packageSearch, setPackageSearch] = useState('');
  const [packagesOrder, setPackagesOrder] = useState([]);
  const [editingPackage, setEditingPackage] = useState(null);

  // Sync packagesOrder when packages change
  useEffect(() => {
    if (packages.length > 0) {
      setPackagesOrder(packages.map(p => p.id));
    }
  }, [packages]);

  // DnD sensors for drag and drop
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const [packageForm, setPackageForm] = useState({
    name: '',
    send_to_telegram: false,
    platform: '',
    service_type: '',
    quantity: '',
    quantity_max: '',
    has_variable_quantity: false,
    price: '',
    description: '',
    post_order_video_enabled: false,
    post_order_video_url: '',
    post_order_video_title: '',
    auto_complete_enabled: false,
    auto_complete_minutes: '1',
    smmgen_service_id: '',
    smmcost_service_id: '',
    jbsmmpanel_service_id: '',
    worldofsmm_service_id: '',
    g1618_service_id: '',
    oldsmm_service_id: '',
    apiowner_service_id: '',
    tiksta_service_id: '',
    smmraja_service_id: '',
    smmtake_service_id: '',
    quickmedia_service_id: '',
    custom_provider_service_ids: {},
    url_type: '',
    enabled: true,
    display_order: '0',
    is_combo: false,
    combo_package_ids: [],
    combo_smmgen_service_ids: []
  });

  const debouncedSearch = useDebounce(packageSearch, 300);

  const filteredPackages = useMemo(() => {
    if (!debouncedSearch) {
      if (!packagesOrder.length) return packages;
      const orderMap = new Map();
      packagesOrder.forEach((id, index) => orderMap.set(id, index));
      return [...packages].sort((a, b) => {
        const indexA = orderMap.has(a.id) ? orderMap.get(a.id) : 9999;
        const indexB = orderMap.has(b.id) ? orderMap.get(b.id) : 9999;
        return indexA - indexB;
      });
    }

    const searchLower = debouncedSearch.toLowerCase();
    return packages.filter(p =>
      p.name?.toLowerCase().includes(searchLower) ||
      p.platform?.toLowerCase().includes(searchLower) ||
      p.service_type?.toLowerCase().includes(searchLower)
    );
  }, [packages, debouncedSearch, packagesOrder]);

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const currentOrder = packagesOrder.length > 0 ? packagesOrder : packages.map(p => p.id);
      const oldIndex = currentOrder.indexOf(active.id);
      const newIndex = currentOrder.indexOf(over.id);

      if (oldIndex !== -1 && newIndex !== -1) {
        const newOrder = arrayMove(currentOrder, oldIndex, newIndex);
        setPackagesOrder(newOrder);
        reorderPackages.mutate(newOrder);
      }
    }
  }, [packagesOrder, packages, reorderPackages]);

  const handleCreatePackage = useCallback(async (e) => {
    e.preventDefault();
    try {
      const quantityFields = normalizePackageQuantityFields(packageForm);
      const autoCompleteFields = normalizeAutoCompleteFields(packageForm);
      await createPackage.mutateAsync({
        name: packageForm.name,
        send_to_telegram: Boolean(packageForm.send_to_telegram),
        platform: packageForm.platform,
        service_type: packageForm.service_type,
        quantity: quantityFields.quantity,
        quantity_max: quantityFields.quantity_max,
        price: parseFloat(packageForm.price),
        description: packageForm.description || null,
        post_order_video_enabled: Boolean(packageForm.post_order_video_enabled),
        post_order_video_url: packageForm.post_order_video_url?.trim() || null,
        post_order_video_title: packageForm.post_order_video_title?.trim() || null,
        ...autoCompleteFields,
        smmgen_service_id: packageForm.smmgen_service_id || null,
        smmcost_service_id: packageForm.smmcost_service_id || null,
        jbsmmpanel_service_id: packageForm.jbsmmpanel_service_id ? parseInt(packageForm.jbsmmpanel_service_id) : null,
        worldofsmm_service_id: packageForm.worldofsmm_service_id || null,
        g1618_service_id: packageForm.g1618_service_id || null,
        oldsmm_service_id: packageForm.oldsmm_service_id || null,
        apiowner_service_id: packageForm.apiowner_service_id || null,
        tiksta_service_id: packageForm.tiksta_service_id || null,
        smmraja_service_id: packageForm.smmraja_service_id || null,
        smmtake_service_id: packageForm.smmtake_service_id || null,
        quickmedia_service_id: packageForm.quickmedia_service_id || null,
        custom_provider_service_ids: packageForm.custom_provider_service_ids || {},
        url_type: packageForm.url_type || null,
        enabled: Boolean(packageForm.enabled !== false),
        display_order: parseInt(packageForm.display_order) || 0,
        is_combo: packageForm.is_combo || false,
        combo_package_ids: packageForm.is_combo && packageForm.combo_package_ids.length > 0
          ? packageForm.combo_package_ids
          : null,
        combo_smmgen_service_ids: packageForm.is_combo && packageForm.combo_smmgen_service_ids.length > 0
          ? packageForm.combo_smmgen_service_ids
          : null
      });

      setPackageForm({
        name: '',
        platform: '',
        service_type: '',
        quantity: '',
        quantity_max: '',
        has_variable_quantity: false,
        price: '',
        description: '',
        post_order_video_enabled: false,
        post_order_video_url: '',
        post_order_video_title: '',
        auto_complete_enabled: false,
        auto_complete_minutes: '1',
        smmgen_service_id: '',
        smmcost_service_id: '',
        jbsmmpanel_service_id: '',
        worldofsmm_service_id: '',
        g1618_service_id: '',
        oldsmm_service_id: '',
        apiowner_service_id: '',
        tiksta_service_id: '',
        smmraja_service_id: '',
        smmtake_service_id: '',
        quickmedia_service_id: '',
        custom_provider_service_ids: {},
        url_type: '',
        enabled: true,
        display_order: '0',
        is_combo: false,
        combo_package_ids: [],
        combo_smmgen_service_ids: []
      });
    } catch (error) {
      if (
        error?.message?.includes('Auto-complete time') ||
        error?.message?.includes('Max quantity') ||
        error?.message?.includes('Quantity must be')
      ) {
        toast.error(error.message);
      }
      // Other errors handled by mutation
    }
  }, [packageForm, createPackage]);

  const handleUpdatePackage = useCallback(async (packageId, updates) => {
    try {
      await updatePackage.mutateAsync({ packageId, updates });
      setEditingPackage(null);
    } catch (error) {
      // Error handled by mutation
    }
  }, [updatePackage]);

  const handleToggleTelegram = useCallback(async (packageId, currentSendToTelegram) => {
    try {
      await updatePackage.mutateAsync({
        packageId,
        updates: { send_to_telegram: !currentSendToTelegram }
      });
      toast.success(!currentSendToTelegram ? 'Package routed to Telegram bot' : 'Package unrouted from Telegram bot');
    } catch (error) {
      toast.error('Failed to update Telegram routing');
    }
  }, [updatePackage]);

  const handleTogglePC = useCallback(async (packageId, currentSendToPC) => {
    try {
      await updatePackage.mutateAsync({
        packageId,
        updates: { send_to_pc: !currentSendToPC }
      });
      toast.success(!currentSendToPC ? 'Package routed to PC automation' : 'Package unrouted from PC automation');
    } catch (error) {
      toast.error('Failed to update PC automation routing');
    }
  }, [updatePackage]);

  const handleTogglePackage = useCallback(async (packageId, currentEnabled) => {
    try {
      await updatePackage.mutateAsync({
        packageId,
        updates: { enabled: !currentEnabled }
      });
    } catch (error) {
      // Error handled by mutation
    }
  }, [updatePackage]);

  const handleDeletePackage = useCallback(async (packageId) => {
    const pkg = packages.find(p => p.id === packageId);
    if (!pkg) return;

    // Check if there are any orders using this package
    const { data: ordersUsingPackage } = await queryClient.fetchQuery({
      queryKey: ['admin', 'orders'],
      queryFn: async () => {
        const { supabase } = await import('@/lib/supabase');
        const { data } = await supabase
          .from('orders')
          .select('id')
          .eq('promotion_package_id', packageId);
        return data || [];
      }
    });

    const orderCount = ordersUsingPackage?.length || 0;
    if (orderCount > 0) {
      const confirmMessage = `Warning: This package has ${orderCount} order${orderCount === 1 ? '' : 's'} associated with it. Deleting this package will remove the package reference from those orders. Are you sure you want to continue?`;
      if (!confirm(confirmMessage)) {
        return;
      }
    } else {
      if (!confirm('Are you sure you want to delete this promotion package? This action cannot be undone.')) {
        return;
      }
    }

    try {
      await deletePackage.mutateAsync(packageId);
    } catch (error) {
      // Error handled by mutation
    }
  }, [packages, deletePackage, queryClient]);

  const handleRefresh = useCallback(() => {
    refetch();
  }, [refetch]);

  const formatQuantity = (quantity) => {
    if (quantity >= 1000000) {
      return `${(quantity / 1000000).toFixed(1)}M`;
    } else if (quantity >= 1000) {
      return `${(quantity / 1000).toFixed(1)}K`;
    }
    return quantity.toString();
  };

  // Handle error state (e.g., table doesn't exist)
  if (error) {
    const isTableMissing = error?.message?.includes('relation') ||
      error?.message?.includes('does not exist') ||
      error?.code === '42P01';

    return (
      <div className="space-y-6">
        <div className="bg-yellow-50 border-2 border-yellow-200 rounded-lg p-6">
          <h2 className="text-xl font-bold text-yellow-900 mb-2 flex items-center gap-2">
            <Tag className="w-6 h-6" />
            Database Setup Required
          </h2>
          {isTableMissing ? (
            <div className="space-y-3">
              <p className="text-yellow-800">
                The promotion_packages table has not been created yet. Please run the following migrations in your Supabase SQL Editor:
              </p>
              <ol className="list-decimal list-inside space-y-2 text-yellow-800 ml-4">
                <li>Run <code className="bg-yellow-100 px-2 py-1 rounded">CREATE_PROMOTION_PACKAGES.sql</code></li>
                <li>Run <code className="bg-yellow-100 px-2 py-1 rounded">ADD_RLS_PROMOTION_PACKAGES.sql</code></li>
                <li>Run <code className="bg-yellow-100 px-2 py-1 rounded">ADD_PROMOTION_PACKAGE_TO_ORDERS.sql</code></li>
              </ol>
              <p className="text-sm text-yellow-700 mt-4">
                These migration files are located in: <code className="bg-yellow-100 px-2 py-1 rounded">database/migrations/</code>
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-yellow-800 font-medium">Error loading promotion packages:</p>
              <p className="text-sm text-yellow-700">{error.message || 'Unknown error occurred'}</p>
              <Button
                onClick={() => refetch()}
                variant="outline"
                className="mt-4 border-yellow-300 text-yellow-800 hover:bg-yellow-100"
              >
                Retry
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-8 shadow-sm">
          <div className="h-8 w-48 bg-gray-200 rounded animate-pulse mb-6"></div>
          <div className="space-y-5">
            <div className="grid md:grid-cols-2 gap-4">
              <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
              <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
            </div>
            <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
            <div className="grid md:grid-cols-3 gap-4">
              <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
              <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
              <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
            </div>
            <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Add Package Form */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-8 shadow-sm">
        <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
          <Tag className="w-6 h-6" />
          Add New Promotion Package
        </h2>
        <form onSubmit={handleCreatePackage} className="space-y-5">
          <div>
            <Label>Package Name</Label>
            <Input
              placeholder="e.g., 1M TikTok Views Package"
              value={packageForm.name}
              onChange={(e) => setPackageForm({ ...packageForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <Label>Platform</Label>
              <Select value={packageForm.platform} onValueChange={(value) => setPackageForm({ ...packageForm, platform: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select platform" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="instagram">Instagram</SelectItem>
                  <SelectItem value="tiktok">TikTok</SelectItem>
                  <SelectItem value="youtube">YouTube</SelectItem>
                  <SelectItem value="facebook">Facebook</SelectItem>
                  <SelectItem value="twitter">Twitter</SelectItem>
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
                  <SelectItem value="telegram">Telegram</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Service Type</Label>
              <Input
                placeholder="e.g., views, likes, followers"
                value={packageForm.service_type}
                onChange={(e) => setPackageForm({ ...packageForm, service_type: e.target.value })}
                required
              />
            </div>
          </div>
          <PackageQuantityRangeField formState={packageForm} setFormState={setPackageForm} />
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <Label>Price (GHS)</Label>
              <Input
                type="number"
                step="0.01"
                placeholder="200.00"
                value={packageForm.price}
                onChange={(e) => setPackageForm({ ...packageForm, price: e.target.value })}
                required
              />
              <p className="text-xs text-gray-500 mt-1">Fixed price in GHS</p>
            </div>
            <div>
              <Label>Display Order</Label>
              <Input
                type="number"
                placeholder="0"
                value={packageForm.display_order}
                onChange={(e) => setPackageForm({ ...packageForm, display_order: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Lower numbers appear first</p>
            </div>
          </div>
          <div>
            <Label>Description</Label>
            <Textarea
              placeholder="Package description (optional)"
              value={packageForm.description}
              onChange={(e) => setPackageForm({ ...packageForm, description: e.target.value })}
              rows={4}
              className="resize-y"
            />
          </div>

          <PostOrderVideoConfigCard
            enabled={packageForm.post_order_video_enabled}
            videoUrl={packageForm.post_order_video_url}
            videoTitle={packageForm.post_order_video_title}
            onChange={(next) => setPackageForm((prev) => applyPostOrderVideoChange(prev, next))}
            folder="post-order-videos/packages"
            description="Automatically plays after a customer places an order for this promo package. Cannot be closed until 90% is watched."
          />

          <AutoCompleteConfigCard
            enabled={packageForm.auto_complete_enabled}
            minutes={packageForm.auto_complete_minutes}
            hasProvider={hasExternalProviderConfigured(packageForm)}
            onChange={(next) => setPackageForm((prev) => ({ ...prev, ...next }))}
          />
          <div>
            <Label>SMMGen Service ID</Label>
            <Input
              placeholder="SMMGen API service ID (optional)"
              value={packageForm.smmgen_service_id}
              onChange={(e) => setPackageForm({ ...packageForm, smmgen_service_id: e.target.value })}
            />
            <p className="text-xs text-gray-500 mt-1">Enter the SMMGen API service ID for integration</p>
          </div>

          {/* URL Type Validation */}
          <div className="p-4 border border-blue-200 rounded-lg bg-blue-50 space-y-2">
            <Label className="text-sm font-semibold text-blue-900">URL Type Validation</Label>
            <p className="text-xs text-blue-700">
              Set the link type customers must provide. The system will automatically validate the URL before placing the order.
            </p>
            <Select
              value={packageForm.url_type || 'none'}
              onValueChange={(value) => setPackageForm({ ...packageForm, url_type: value === 'none' ? '' : value })}
            >
              <SelectTrigger className="bg-white">
                <SelectValue placeholder="Select URL type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No Validation (accept any URL)</SelectItem>
                <SelectItem value="post">Post / Content URL — e.g. Likes, Views, Comments</SelectItem>
                <SelectItem value="profile">Profile / Page URL — e.g. Followers, Subscribers</SelectItem>
              </SelectContent>
            </Select>
            {packageForm.url_type === 'post' && (
              <p className="text-xs text-green-700 font-medium">
                ✓ Customers must enter a post/video/reel/content URL. Profile URLs will be rejected.
              </p>
            )}
            {packageForm.url_type === 'profile' && (
              <p className="text-xs text-green-700 font-medium">
                ✓ Customers must enter a profile/page/channel URL. Post URLs will be rejected.
              </p>
            )}
            {!packageForm.url_type && (
              <p className="text-xs text-gray-500">
                No URL type check. Any valid URL will be accepted.
              </p>
            )}
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <Label>SMMCost ID</Label>
              <Input
                placeholder="SMMCost ID"
                value={packageForm.smmcost_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, smmcost_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>JB SMM ID</Label>
              <Input
                type="number"
                placeholder="JB SMM ID"
                value={packageForm.jbsmmpanel_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, jbsmmpanel_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>WorldOfSMM ID</Label>
              <Input
                placeholder="WorldOfSMM ID"
                value={packageForm.worldofsmm_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, worldofsmm_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>G1618 ID</Label>
              <Input
                placeholder="G1618 ID"
                value={packageForm.g1618_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, g1618_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>OldSMM ID</Label>
              <Input
                placeholder="OldSMM ID"
                value={packageForm.oldsmm_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, oldsmm_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>ApiOwner ID</Label>
              <Input
                placeholder="ApiOwner ID"
                value={packageForm.apiowner_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, apiowner_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>Tiksta ID</Label>
              <Input
                placeholder="Tiksta ID"
                value={packageForm.tiksta_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, tiksta_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>SMM Raja ID</Label>
              <Input
                placeholder="SMM Raja ID"
                value={packageForm.smmraja_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, smmraja_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>SMM Take ID</Label>
              <Input
                placeholder="SMM Take ID"
                value={packageForm.smmtake_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, smmtake_service_id: e.target.value })}
              />
            </div>
            <div>
              <Label>QuickMedia ID</Label>
              <Input
                placeholder="QuickMedia ID"
                value={packageForm.quickmedia_service_id}
                onChange={(e) => setPackageForm({ ...packageForm, quickmedia_service_id: e.target.value })}
              />
            </div>
            {dynamicProviders.map(provider => (
              <div key={provider.slug}>
                <Label>{provider.name} ID</Label>
                <Input
                  placeholder={`${provider.name} ID`}
                  value={packageForm.custom_provider_service_ids?.[provider.slug] || ''}
                  onChange={(e) => setPackageForm({
                    ...packageForm,
                    custom_provider_service_ids: {
                      ...(packageForm.custom_provider_service_ids || {}),
                      [provider.slug]: e.target.value
                    }
                  })}
                />
              </div>
            ))}
          </div>

          {/* Combo Package Options */}
          <div className="space-y-4 p-4 border border-gray-200 rounded-lg bg-gray-50">
            <div className="flex items-center space-x-2">
              <input
                type="checkbox"
                id="is_combo"
                checked={packageForm.is_combo}
                onChange={(e) => setPackageForm({ ...packageForm, is_combo: e.target.checked })}
                className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
              />
              <Label htmlFor="is_combo" className="text-sm font-medium text-gray-900">
                This is a combo package (combines multiple packages)
              </Label>
            </div>

            {packageForm.is_combo && (
              <div className="space-y-3 mt-3">
                <div>
                  <Label className="text-sm font-medium">Component Packages</Label>
                  <p className="text-xs text-gray-500 mb-2">Select the packages to include in this combo</p>
                  <div className="max-h-60 overflow-y-auto border border-gray-200 rounded p-2 bg-white space-y-2">
                    {packages.filter(p => !p.is_combo).map((pkg) => {
                      const normalizedIds = normalizeComboPackages(packageForm.combo_package_ids);
                      const isSelected = normalizedIds.some(item => item.id === pkg.id);
                      const componentItem = normalizedIds.find(item => item.id === pkg.id);
                      const customPrice = componentItem ? componentItem.combo_price : null;

                      return (
                        <div key={pkg.id} className="flex flex-col md:flex-row md:items-center justify-between py-2 border-b border-gray-100 last:border-0 gap-2">
                          <div className="flex items-center space-x-2">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                let updated;
                                if (e.target.checked) {
                                  updated = [...normalizedIds, { id: pkg.id, combo_price: pkg.price }];
                                } else {
                                  updated = normalizedIds.filter(item => item.id !== pkg.id);
                                }
                                setPackageForm({
                                  ...packageForm,
                                  combo_package_ids: updated
                                });
                              }}
                              className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
                            />
                            <Label className="text-sm text-gray-700">
                              {pkg.name} ({pkg.platform} - {pkg.price} GHS)
                            </Label>
                          </div>
                          {isSelected && (
                            <div className="flex items-center space-x-2 pl-6 md:pl-0">
                              <span className="text-xs text-gray-500">Combo price:</span>
                              <input
                                type="number"
                                step="0.01"
                                value={customPrice !== null && customPrice !== undefined ? customPrice : ''}
                                placeholder={pkg.price}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const updated = normalizedIds.map(item => 
                                    item.id === pkg.id 
                                      ? { ...item, combo_price: val === '' ? null : parseFloat(val) } 
                                      : item
                                  );
                                  setPackageForm({
                                    ...packageForm,
                                    combo_package_ids: updated
                                  });
                                }}
                                className="w-24 px-2 py-1 text-xs border border-gray-300 rounded focus:ring-indigo-500"
                              />
                              <span className="text-xs text-gray-500">GHS</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {packageForm.is_combo && packageForm.combo_package_ids && packageForm.combo_package_ids.length > 0 && (
                  <div className="flex items-center justify-between p-2 bg-indigo-50 rounded border border-indigo-100 text-xs">
                    <span className="text-indigo-700 font-medium">
                      Sum of combo components: {
                        normalizeComboPackages(packageForm.combo_package_ids).reduce((sum, item) => {
                          const val = item.combo_price !== null && item.combo_price !== undefined ? parseFloat(item.combo_price) : 0;
                          return sum + (isNaN(val) ? 0 : val);
                        }, 0).toFixed(2)
                      } GHS
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const sum = normalizeComboPackages(packageForm.combo_package_ids).reduce((sum, item) => {
                          const val = item.combo_price !== null && item.combo_price !== undefined ? parseFloat(item.combo_price) : 0;
                          return sum + (isNaN(val) ? 0 : val);
                        }, 0);
                        setPackageForm({ ...packageForm, price: sum.toFixed(2) });
                      }}
                      className="text-xs h-7 py-1 px-2 border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                    >
                      Apply to Total Price
                    </Button>
                  </div>
                )}

                <div>
                  <Label className="text-sm font-medium">SMMGen Service IDs (comma-separated)</Label>
                  <Input
                    placeholder="123, 456 (one for each component package)"
                    value={packageForm.combo_smmgen_service_ids?.join(', ') || ''}
                    onChange={(e) => {
                      const ids = e.target.value.split(',').map(id => id.trim()).filter(id => id);
                      setPackageForm({ ...packageForm, combo_smmgen_service_ids: ids });
                    }}
                    className="mt-1"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Enter SMMGen service IDs in the same order as component packages
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Enabled Package Option */}
          <div className="flex items-center space-x-2 p-4 border border-gray-200 rounded-lg bg-green-50">
            <input
              type="checkbox"
              id="enabled"
              checked={Boolean(packageForm.enabled !== false)}
              onChange={(e) => {
                const newEnabled = e.target.checked;
                setPackageForm({ ...packageForm, enabled: newEnabled });
              }}
              className="w-4 h-4 text-green-600 border-gray-300 rounded focus:ring-green-500"
            />
            <Label htmlFor="enabled" className="text-sm font-medium text-gray-900">
              Enabled (package is visible to users)
            </Label>
          </div>

          <Button
            type="submit"
            disabled={createPackage.isPending}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white h-11 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            {createPackage.isPending ? 'Creating...' : 'Create Promotion Package'}
          </Button>
        </form>
      </div>

      {/* Packages List */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row gap-4 mb-6">
          <div className="flex items-center gap-4">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">All Promotion Packages</h2>
            <Button
              onClick={handleRefresh}
              disabled={isLoading}
              variant="outline"
              size="sm"
              className="flex items-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
            <Input
              placeholder="Search packages..."
              value={packageSearch}
              onChange={(e) => setPackageSearch(e.target.value)}
              className="pl-10"
            />
          </div>
        </div>
        {debouncedSearch && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center justify-between">
            <span>Reordering is disabled while searching. Clear the search input to drag and reorder packages.</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPackageSearch('')}
              className="h-6 px-2 text-xs text-amber-900 hover:bg-amber-100"
            >
              Clear Search
            </Button>
          </div>
        )}

        <div className="space-y-4">
          {filteredPackages.length === 0 ? (
            <p className="text-gray-600 text-center py-8">No promotion packages found</p>
          ) : debouncedSearch ? (
            // When searching, render static items without active drag listeners
            filteredPackages.map((pkg) => (
              <SortablePromotionPackageItem
                key={pkg.id}
                pkg={pkg}
                editingPackage={editingPackage}
                setEditingPackage={setEditingPackage}
                handleTogglePackage={handleTogglePackage}
                handleToggleTelegram={handleToggleTelegram}
                handleDeletePackage={handleDeletePackage}
                handleUpdatePackage={handleUpdatePackage}
                packages={packages}
                dynamicProviders={dynamicProviders}
                isUpdating={updatePackage.isPending}
                isDeleting={deletePackage.isPending}
                formatQuantity={formatQuantity}
                isDragDisabled={true}
              />
            ))
          ) : (
            // When not searching, enable drag-and-drop reordering
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={filteredPackages.map((p) => p.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-4">
                  {filteredPackages.map((pkg) => (
                    <SortablePromotionPackageItem
                      key={pkg.id}
                      pkg={pkg}
                      editingPackage={editingPackage}
                      setEditingPackage={setEditingPackage}
                      handleTogglePackage={handleTogglePackage}
                      handleToggleTelegram={handleToggleTelegram}
                      handleDeletePackage={handleDeletePackage}
                      handleUpdatePackage={handleUpdatePackage}
                      packages={packages}
                      dynamicProviders={dynamicProviders}
                      isUpdating={updatePackage.isPending}
                      isDeleting={deletePackage.isPending}
                      formatQuantity={formatQuantity}
                      isDragDisabled={false}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>
      </div>
    </div>
  );
});

// Package Edit Form Component
const PackageEditForm = ({ pkg, onSave, onCancel, packages = [], dynamicProviders = [] }) => {
  const [formData, setFormData] = useState({
    name: pkg.name,
    send_to_telegram: pkg.send_to_telegram || false,
    send_to_pc: pkg.send_to_pc || false,
    platform: pkg.platform,
    service_type: pkg.service_type,
    quantity: pkg.quantity,
    quantity_max: pkg.quantity_max != null ? String(pkg.quantity_max) : '',
    has_variable_quantity: hasVariableQuantityRange(pkg),
    price: pkg.price,
    description: pkg.description || '',
    post_order_video_enabled: pkg.post_order_video_enabled === true,
    post_order_video_url: pkg.post_order_video_url || '',
    post_order_video_title: pkg.post_order_video_title || '',
    auto_complete_enabled: pkg.auto_complete_enabled === true,
    auto_complete_minutes:
      pkg.auto_complete_minutes != null ? String(pkg.auto_complete_minutes) : '1',
    smmgen_service_id: pkg.smmgen_service_id || '',
    smmcost_service_id: pkg.smmcost_service_id || '',
    jbsmmpanel_service_id: pkg.jbsmmpanel_service_id || '',
    worldofsmm_service_id: pkg.worldofsmm_service_id || '',
    g1618_service_id: pkg.g1618_service_id || '',
    oldsmm_service_id: pkg.oldsmm_service_id || '',
    apiowner_service_id: pkg.apiowner_service_id || '',
    tiksta_service_id: pkg.tiksta_service_id || '',
    smmraja_service_id: pkg.smmraja_service_id || '',
    smmtake_service_id: pkg.smmtake_service_id || '',
    quickmedia_service_id: pkg.quickmedia_service_id || '',
    custom_provider_service_ids: pkg.custom_provider_service_ids || {},
    url_type: pkg.url_type || '',
    enabled: pkg.enabled === true,
    display_order: pkg.display_order || 0,
    is_combo: pkg.is_combo || false,
    combo_package_ids: normalizeComboPackages(pkg.combo_package_ids),
    combo_smmgen_service_ids: pkg.combo_smmgen_service_ids || []
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    let quantityFields;
    let autoCompleteFields;
    try {
      quantityFields = normalizePackageQuantityFields(formData);
      autoCompleteFields = normalizeAutoCompleteFields(formData);
    } catch (err) {
      toast.error(err.message);
      return;
    }

    onSave({
      name: formData.name,
      send_to_telegram: Boolean(formData.send_to_telegram),
      send_to_pc: Boolean(formData.send_to_pc),
      platform: formData.platform,
      service_type: formData.service_type,
      quantity: quantityFields.quantity,
      quantity_max: quantityFields.quantity_max,
      price: parseFloat(formData.price),
      description: formData.description || null,
      post_order_video_enabled: Boolean(formData.post_order_video_enabled),
      post_order_video_url: formData.post_order_video_url?.trim() || null,
      post_order_video_title: formData.post_order_video_title?.trim() || null,
      ...autoCompleteFields,
      smmgen_service_id: formData.smmgen_service_id || null,
      smmcost_service_id: formData.smmcost_service_id || null,
      jbsmmpanel_service_id: formData.jbsmmpanel_service_id ? parseInt(formData.jbsmmpanel_service_id) : null,
      worldofsmm_service_id: formData.worldofsmm_service_id || null,
      g1618_service_id: formData.g1618_service_id || null,
      oldsmm_service_id: formData.oldsmm_service_id || null,
      apiowner_service_id: formData.apiowner_service_id || null,
      tiksta_service_id: formData.tiksta_service_id || null,
      smmraja_service_id: formData.smmraja_service_id || null,
      smmtake_service_id: formData.smmtake_service_id || null,
      quickmedia_service_id: formData.quickmedia_service_id || null,
      custom_provider_service_ids: formData.custom_provider_service_ids || {},
      url_type: formData.url_type || null,
      enabled: Boolean(formData.enabled !== false),
      display_order: parseInt(formData.display_order) || 0,
      is_combo: formData.is_combo || false,
      combo_package_ids: formData.is_combo && formData.combo_package_ids.length > 0
        ? formData.combo_package_ids
        : null,
      combo_smmgen_service_ids: formData.is_combo && formData.combo_smmgen_service_ids.length > 0
        ? formData.combo_smmgen_service_ids
        : null
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <Label>Package Name</Label>
        <Input
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          required
        />
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <Label>Platform</Label>
          <Select value={formData.platform} onValueChange={(value) => setFormData({ ...formData, platform: value })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="instagram">Instagram</SelectItem>
              <SelectItem value="tiktok">TikTok</SelectItem>
              <SelectItem value="youtube">YouTube</SelectItem>
              <SelectItem value="facebook">Facebook</SelectItem>
              <SelectItem value="twitter">Twitter</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Service Type</Label>
          <Input
            value={formData.service_type}
            onChange={(e) => setFormData({ ...formData, service_type: e.target.value })}
            required
          />
        </div>
      </div>
      <PackageQuantityRangeField formState={formData} setFormState={setFormData} />
      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <Label>Price (GHS)</Label>
          <Input
            type="number"
            step="0.01"
            value={formData.price}
            onChange={(e) => setFormData({ ...formData, price: e.target.value })}
            required
          />
        </div>
        <div>
          <Label>Display Order</Label>
          <Input
            type="number"
            value={formData.display_order}
            onChange={(e) => setFormData({ ...formData, display_order: e.target.value })}
          />
        </div>
      </div>
      <div>
        <Label>Description</Label>
        <Textarea
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          rows={4}
          className="resize-y"
        />
      </div>

      <PostOrderVideoConfigCard
        enabled={formData.post_order_video_enabled}
        videoUrl={formData.post_order_video_url}
        videoTitle={formData.post_order_video_title}
        onChange={(next) => setFormData((prev) => applyPostOrderVideoChange(prev, next))}
        folder="post-order-videos/packages"
        description="Automatically plays after a customer places an order for this promo package. Cannot be closed until 90% is watched."
      />

      <AutoCompleteConfigCard
        enabled={formData.auto_complete_enabled}
        minutes={formData.auto_complete_minutes}
        hasProvider={hasExternalProviderConfigured(formData)}
        onChange={(next) => setFormData((prev) => ({ ...prev, ...next }))}
      />
      <div>
        <Label>SMMGen Service ID</Label>
        <Input
          value={formData.smmgen_service_id}
          onChange={(e) => setFormData({ ...formData, smmgen_service_id: e.target.value })}
        />
      </div>

      {/* URL Type Validation */}
      <div className="p-4 border border-blue-200 rounded-lg bg-blue-50 space-y-2">
        <Label className="text-sm font-semibold text-blue-900">URL Type Validation</Label>
        <p className="text-xs text-blue-700">
          Set the link type customers must provide. The system will automatically validate the URL before placing the order.
        </p>
        <Select
          value={formData.url_type || 'none'}
          onValueChange={(value) => setFormData({ ...formData, url_type: value === 'none' ? '' : value })}
        >
          <SelectTrigger className="bg-white">
            <SelectValue placeholder="Select URL type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No Validation (accept any URL)</SelectItem>
            <SelectItem value="post">Post / Content URL — e.g. Likes, Views, Comments</SelectItem>
            <SelectItem value="profile">Profile / Page URL — e.g. Followers, Subscribers</SelectItem>
          </SelectContent>
        </Select>
        {formData.url_type === 'post' && (
          <p className="text-xs text-green-700 font-medium">
            ✓ Customers must enter a post/video/reel/content URL. Profile URLs will be rejected.
          </p>
        )}
        {formData.url_type === 'profile' && (
          <p className="text-xs text-green-700 font-medium">
            ✓ Customers must enter a profile/page/channel URL. Post URLs will be rejected.
          </p>
        )}
        {!formData.url_type && (
          <p className="text-xs text-gray-500">
            No URL type check. Any valid URL will be accepted.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 pb-2">
        <div>
          <Label className="text-xs">SMMCost ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.smmcost_service_id}
            onChange={(e) => setFormData({ ...formData, smmcost_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">JB SMM ID</Label>
          <Input
            type="number"
            className="h-8 text-xs"
            value={formData.jbsmmpanel_service_id}
            onChange={(e) => setFormData({ ...formData, jbsmmpanel_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">WorldOfSMM ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.worldofsmm_service_id}
            onChange={(e) => setFormData({ ...formData, worldofsmm_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">G1618 ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.g1618_service_id}
            onChange={(e) => setFormData({ ...formData, g1618_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">OldSMM ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.oldsmm_service_id}
            onChange={(e) => setFormData({ ...formData, oldsmm_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">ApiOwner ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.apiowner_service_id}
            onChange={(e) => setFormData({ ...formData, apiowner_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">Tiksta ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.tiksta_service_id}
            onChange={(e) => setFormData({ ...formData, tiksta_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">SMM Raja ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.smmraja_service_id}
            onChange={(e) => setFormData({ ...formData, smmraja_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">SMM Take ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.smmtake_service_id}
            onChange={(e) => setFormData({ ...formData, smmtake_service_id: e.target.value })}
          />
        </div>
        <div>
          <Label className="text-xs">QuickMedia ID</Label>
          <Input
            className="h-8 text-xs"
            value={formData.quickmedia_service_id}
            onChange={(e) => setFormData({ ...formData, quickmedia_service_id: e.target.value })}
          />
        </div>
        {dynamicProviders.map(provider => (
          <div key={provider.slug}>
            <Label className="text-xs">{provider.name} ID</Label>
            <Input
              className="h-8 text-xs"
              value={formData.custom_provider_service_ids?.[provider.slug] || ''}
              onChange={(e) => setFormData({
                ...formData,
                custom_provider_service_ids: {
                  ...(formData.custom_provider_service_ids || {}),
                  [provider.slug]: e.target.value
                }
              })}
            />
          </div>
        ))}
      </div>

      {/* Combo Package Options */}
      <div className="space-y-4 p-4 border border-gray-200 rounded-lg bg-gray-50">
        <div className="flex items-center space-x-2">
          <input
            type="checkbox"
            id="is_combo-edit"
            checked={formData.is_combo}
            onChange={(e) => setFormData({ ...formData, is_combo: e.target.checked })}
            className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
          />
          <Label htmlFor="is_combo-edit" className="text-sm font-medium text-gray-900">
            This is a combo package (combines multiple packages)
          </Label>
        </div>

        {formData.is_combo && (
          <div className="space-y-3 mt-3">
            <div>
              <Label className="text-sm font-medium">Component Packages</Label>
              <p className="text-xs text-gray-500 mb-2">Select the packages to include in this combo</p>
              <div className="max-h-60 overflow-y-auto border border-gray-200 rounded p-2 bg-white space-y-2">
                {packages.filter(p => !p.is_combo && p.id !== pkg.id).map((pkgItem) => {
                  const normalizedIds = normalizeComboPackages(formData.combo_package_ids);
                  const isSelected = normalizedIds.some(item => item.id === pkgItem.id);
                  const componentItem = normalizedIds.find(item => item.id === pkgItem.id);
                  const customPrice = componentItem ? componentItem.combo_price : null;

                  return (
                    <div key={pkgItem.id} className="flex flex-col md:flex-row md:items-center justify-between py-2 border-b border-gray-100 last:border-0 gap-2">
                      <div className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            let updated;
                            if (e.target.checked) {
                              updated = [...normalizedIds, { id: pkgItem.id, combo_price: pkgItem.price }];
                            } else {
                              updated = normalizedIds.filter(item => item.id !== pkgItem.id);
                            }
                            setFormData({
                              ...formData,
                              combo_package_ids: updated
                            });
                          }}
                          className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
                        />
                        <Label className="text-sm text-gray-700">
                          {pkgItem.name} ({pkgItem.platform} - {pkgItem.price} GHS)
                        </Label>
                      </div>
                      {isSelected && (
                        <div className="flex items-center space-x-2 pl-6 md:pl-0">
                          <span className="text-xs text-gray-500">Combo price:</span>
                          <input
                            type="number"
                            step="0.01"
                            value={customPrice !== null && customPrice !== undefined ? customPrice : ''}
                            placeholder={pkgItem.price}
                            onChange={(e) => {
                              const val = e.target.value;
                              const updated = normalizedIds.map(item => 
                                item.id === pkgItem.id 
                                  ? { ...item, combo_price: val === '' ? null : parseFloat(val) } 
                                  : item
                              );
                              setFormData({
                                ...formData,
                                combo_package_ids: updated
                              });
                            }}
                            className="w-24 px-2 py-1 text-xs border border-gray-300 rounded focus:ring-indigo-500"
                          />
                          <span className="text-xs text-gray-500">GHS</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {formData.is_combo && formData.combo_package_ids && formData.combo_package_ids.length > 0 && (
              <div className="flex items-center justify-between p-2 bg-indigo-50 rounded border border-indigo-100 text-xs">
                <span className="text-indigo-700 font-medium">
                  Sum of combo components: {
                    normalizeComboPackages(formData.combo_package_ids).reduce((sum, item) => {
                      const val = item.combo_price !== null && item.combo_price !== undefined ? parseFloat(item.combo_price) : 0;
                      return sum + (isNaN(val) ? 0 : val);
                    }, 0).toFixed(2)
                      } GHS
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const sum = normalizeComboPackages(formData.combo_package_ids).reduce((sum, item) => {
                      const val = item.combo_price !== null && item.combo_price !== undefined ? parseFloat(item.combo_price) : 0;
                      return sum + (isNaN(val) ? 0 : val);
                    }, 0);
                    setFormData({ ...formData, price: sum.toFixed(2) });
                  }}
                  className="text-xs h-7 py-1 px-2 border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                >
                  Apply to Total Price
                </Button>
              </div>
            )}

            <div>
              <Label className="text-sm font-medium">SMMGen Service IDs (comma-separated)</Label>
              <Input
                placeholder="123, 456 (one for each component package)"
                value={formData.combo_smmgen_service_ids?.join(', ') || ''}
                onChange={(e) => {
                  const ids = e.target.value.split(',').map(id => id.trim()).filter(id => id);
                  setFormData({ ...formData, combo_smmgen_service_ids: ids });
                }}
                className="mt-1"
              />
              <p className="text-xs text-gray-500 mt-1">
                Enter SMMGen service IDs in the same order as component packages
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center space-x-2">
        <input
          type="checkbox"
          id="send_to_telegram-edit"
          checked={Boolean(formData.send_to_telegram)}
          onChange={(e) => setFormData({ ...formData, send_to_telegram: e.target.checked })}
          className="w-4 h-4 text-sky-600 border-gray-300 rounded focus:ring-sky-500"
        />
        <Label htmlFor="send_to_telegram-edit">Route to Telegram Bot (Manual worker execution)</Label>
      </div>

      <div className="flex items-center space-x-2">
        <input
          type="checkbox"
          id="send_to_pc-edit"
          checked={Boolean(formData.send_to_pc)}
          onChange={(e) => setFormData({ ...formData, send_to_pc: e.target.checked })}
          className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
        />
        <Label htmlFor="send_to_pc-edit">Send to PC (TikTok Motion Automation)</Label>
      </div>

      <div className="flex items-center space-x-2">
        <input
          type="checkbox"
          id="enabled-edit"
          checked={formData.enabled}
          onChange={(e) => setFormData({ ...formData, enabled: e.target.checked })}
          className="w-4 h-4 text-green-600 border-gray-300 rounded focus:ring-green-500"
        />
        <Label htmlFor="enabled-edit">Enabled</Label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm">Save</Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
};

AdminPromotionPackages.displayName = 'AdminPromotionPackages';

export default AdminPromotionPackages;

