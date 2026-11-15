import React, { memo, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useAdminServices, useCreateService, useUpdateService, useDeleteService, useReorderServices } from '@/hooks/useAdminServices';
import { useDebounce } from '@/hooks/useDebounce';
import ServiceEditForm from '@/components/admin/ServiceEditForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, RefreshCw, Edit, Trash2, Power, PowerOff, Layers, CheckCircle, GripVertical, Video, UploadCloud, Loader2, Send, Laptop } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { getDynamicProviders } from '@/lib/dynamicProviders';
import ServiceVideoGuideCard from '@/components/dashboard/ServiceVideoGuideCard';
import PostOrderVideoConfigCard from '@/components/admin/PostOrderVideoConfigCard';
import AutoCompleteConfigCard from '@/components/admin/AutoCompleteConfigCard';
import {
  applyPostOrderVideoChange,
  hasExternalProviderConfigured,
  normalizeAutoCompleteFields,
} from '@/lib/autoCompleteConfig';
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

const normalizeComboServices = (comboServiceIds) => {
  if (!Array.isArray(comboServiceIds)) return [];
  return comboServiceIds.map(item => {
    if (typeof item === 'string') {
      return { id: item, combo_rate: null };
    }
    if (item && typeof item === 'object' && item.id) {
      return { id: item.id, combo_rate: item.combo_rate ?? null };
    }
    return null;
  }).filter(Boolean);
};

// Sortable Service Item Component
const SortableServiceItem = memo(({ service, editingService, onEdit, onToggle, onToggleTelegram, onTogglePC, onDelete, updateServicePending, deleteServicePending, onSave, onCancel, services }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: service.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`p-4 rounded-xl transition-all ${service.enabled === false
        ? 'bg-gray-100/50 border-2 border-gray-300 opacity-75'
        : 'bg-white/50 border-2 border-green-200'
        } ${isDragging ? 'cursor-grabbing' : ''}`}
    >
      {editingService?.id === service.id ? (
        <ServiceEditForm
          service={service}
          services={services}
          onSave={onSave}
          onCancel={onCancel}
        />
      ) : (
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-start gap-3 flex-1">
            <button
              {...attributes}
              {...listeners}
              className="mt-1 cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 transition-colors"
              aria-label="Drag to reorder"
            >
              <GripVertical className="w-5 h-5" />
            </button>
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  {service.enabled !== false ? (
                    <div className="w-3 h-3 rounded-full bg-green-500 animate-pulse"></div>
                  ) : (
                    <div className="w-3 h-3 rounded-full bg-red-500"></div>
                  )}
                  <p className={`font-medium ${service.enabled === false ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                    {service.name}
                  </p>
                </div>
                {service.enabled !== false ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 text-xs font-medium rounded-full border border-green-300">
                    <CheckCircle className="w-3 h-3" />
                    Enabled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 text-red-700 text-xs font-medium rounded-full border border-red-300">
                    <PowerOff className="w-3 h-3" />
                    Disabled
                  </span>
                )}
                {service.video_url && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-700 text-xs font-medium rounded-full border border-purple-200">
                    <Video className="w-3 h-3" />
                    Video Guide
                  </span>
                )}
                {service.is_combo && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-700 text-xs font-medium rounded-full">
                    <Layers className="w-3 h-3" />
                    Combo
                  </span>
                )}
                {service.seller_only && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-100 text-yellow-700 text-xs font-medium rounded-full">
                    Seller Only
                  </span>
                )}
                {service.send_to_telegram && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-100 text-sky-700 text-xs font-medium rounded-full border border-sky-300">
                    <Send className="w-3 h-3" />
                    Telegram Bot
                  </span>
                )}
                {service.send_to_pc && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 text-xs font-medium rounded-full border border-indigo-300">
                    <Laptop className="w-3 h-3" />
                    Send to PC
                  </span>
                )}
              </div>
              <p className={`text-sm ${service.enabled === false ? 'text-gray-400' : 'text-gray-600'}`}>
                {service.platform} • {service.service_type}
              </p>
              <p className={`text-sm ${service.enabled === false ? 'text-gray-400' : 'text-gray-600'}`}>
                Rate: ₵{service.rate}/{service.rate_unit || 1000} • Qty: {service.min_quantity}-{service.max_quantity}
              </p>
              {service.is_combo && service.combo_service_ids && (
                <p className="text-xs text-purple-600 mt-1">
                  Includes {service.combo_service_ids.length} service{service.combo_service_ids.length !== 1 ? 's' : ''}
                </p>
              )}
              {(service.smmgen_service_id || service.smmcost_service_id || service.jbsmmpanel_service_id || service.worldofsmm_service_id || service.g1618_service_id || service.oldsmm_service_id || service.apiowner_service_id || service.tiksta_service_id || service.smmraja_service_id || service.smmtake_service_id || service.quickmedia_service_id || (service.custom_provider_service_ids && Object.values(service.custom_provider_service_ids).some(Boolean))) && (
                <div className="flex flex-wrap gap-2 text-xs text-gray-500 mt-1">
                  {service.smmgen_service_id && (
                    <span>SMMGen ID: {service.smmgen_service_id}</span>
                  )}
                  {service.smmcost_service_id && (
                    <span>SMMCost ID: {service.smmcost_service_id}</span>
                  )}
                  {service.jbsmmpanel_service_id && (
                    <span>JB SMM Panel ID: {service.jbsmmpanel_service_id}</span>
                  )}
                  {service.worldofsmm_service_id && (
                    <span>World of SMM ID: {service.worldofsmm_service_id}</span>
                  )}
                  {service.g1618_service_id && (
                    <span>G1618 ID: {service.g1618_service_id}</span>
                  )}
                  {service.oldsmm_service_id && (
                    <span>OldSMM ID: {service.oldsmm_service_id}</span>
                  )}
                  {service.apiowner_service_id && (
                    <span>ApiOwner ID: {service.apiowner_service_id}</span>
                  )}
                  {service.tiksta_service_id && (
                    <span>Tiksta ID: {service.tiksta_service_id}</span>
                  )}
                  {service.smmraja_service_id && (
                    <span>SMM Raja ID: {service.smmraja_service_id}</span>
                  )}
                  {service.smmtake_service_id && (
                    <span>SMM Take ID: {service.smmtake_service_id}</span>
                  )}
                  {service.quickmedia_service_id && (
                    <span>QuickMedia ID: {service.quickmedia_service_id}</span>
                  )}
                  {service.custom_provider_service_ids && typeof service.custom_provider_service_ids === 'object' && Object.entries(service.custom_provider_service_ids).map(([slug, sid]) => sid ? (
                    <span key={slug} className="capitalize">{slug} ID: {sid}</span>
                  ) : null)}
                </div>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => onToggleTelegram && onToggleTelegram(service.id, service.send_to_telegram === true)}
              variant={service.send_to_telegram === true ? "default" : "outline"}
              size="sm"
              className={service.send_to_telegram === true ? "bg-sky-600 hover:bg-sky-700 text-white" : "text-gray-600 hover:text-sky-600"}
              title={service.send_to_telegram === true ? "Disable Telegram routing" : "Route orders to Telegram bot"}
              disabled={updateServicePending}
            >
              <Send className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => onTogglePC && onTogglePC(service.id, service.send_to_pc === true)}
              variant={service.send_to_pc === true ? "default" : "outline"}
              size="sm"
              className={service.send_to_pc === true ? "bg-indigo-600 hover:bg-indigo-700 text-white" : "text-gray-600 hover:text-indigo-600"}
              title={service.send_to_pc === true ? "Disable PC automation routing" : "Route orders to PC automation"}
              disabled={updateServicePending}
            >
              <Laptop className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => onToggle(service.id, service.enabled === true)}
              variant={service.enabled === true ? "outline" : "default"}
              size="sm"
              className={service.enabled === true ? "" : "bg-green-600 hover:bg-green-700 text-white"}
              title={service.enabled === true ? "Disable service" : "Enable service"}
              disabled={updateServicePending}
            >
              {service.enabled === true ? (
                <PowerOff className="w-4 h-4" />
              ) : (
                <Power className="w-4 h-4" />
              )}
            </Button>
            <Button
              onClick={() => onEdit(service)}
              variant="outline"
              size="sm"
            >
              <Edit className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => onDelete(service.id)}
              variant="destructive"
              size="sm"
              disabled={deleteServicePending}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});

SortableServiceItem.displayName = 'SortableServiceItem';

const AdminServices = memo(() => {
  const queryClient = useQueryClient();
  const { data: services = [], isLoading, refetch } = useAdminServices();
  const createService = useCreateService();
  const updateService = useUpdateService();
  const deleteService = useDeleteService();
  const reorderServices = useReorderServices();

  const { data: dynamicProviders = [] } = useQuery({
    queryKey: ['admin', 'dynamic-providers-active'],
    queryFn: async () => {
      const list = await getDynamicProviders();
      return (list || []).filter(p => p.status === 'active');
    },
    staleTime: 60000
  });

  const [serviceSearch, setServiceSearch] = useState('');
  const [editingService, setEditingService] = useState(null);
  const [servicesOrder, setServicesOrder] = useState([]);

  // Initialize services order when services data changes
  useEffect(() => {
    if (services.length > 0 && servicesOrder.length === 0) {
      setServicesOrder(services.map(s => s.id));
    }
  }, [services, servicesOrder.length]);

  // Sensors for drag and drop
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );
  const [serviceForm, setServiceForm] = useState({
    platform: '',
    service_type: '',
    name: '',
    rate: '',
    rate_unit: '1000',
    min_quantity: '',
    max_quantity: '',
    description: '',
    video_url: '',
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
    is_combo: false,
    combo_service_ids: [],
    combo_smmgen_service_ids: [],
    seller_only: false,
    enabled: true
  });

  const createFileInputRef = useRef(null);
  const [isUploadingCreateVideo, setIsUploadingCreateVideo] = useState(false);
  const [createVideoProgress, setCreateVideoProgress] = useState(0);

  const handleCreateVideoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validVideoTypes = ['video/mp4', 'video/quicktime', 'video/webm', 'video/mkv', 'video/x-matroska'];
    const extension = file.name.split('.').pop()?.toLowerCase();
    const isValidExtension = ['mp4', 'mov', 'webm', 'mkv'].includes(extension || '');

    if (!validVideoTypes.includes(file.type) && !isValidExtension) {
      toast.error('Please upload a valid video file (.mp4, .mov, .webm)');
      return;
    }

    const maxSize = 100 * 1024 * 1024;
    if (file.size > maxSize) {
      toast.error('Video file size must be less than 100MB');
      return;
    }

    setIsUploadingCreateVideo(true);
    setCreateVideoProgress(10);

    try {
      const cleanFileName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
      const fileName = `${Date.now()}_${cleanFileName}`;

      let publicUrl = '';
      let uploadSuccess = false;
      let lastErrorMsg = '';

      const uploadTargets = [
        { bucket: 'service-videos', path: fileName },
        { bucket: 'service-videos', path: `service-guides/${fileName}` },
        { bucket: 'storage', path: `video-tutorials/${fileName}` },
        { bucket: 'storage', path: fileName }
      ];

      for (const target of uploadTargets) {
        setCreateVideoProgress(40);
        const { error: uploadError } = await supabase.storage
          .from(target.bucket)
          .upload(target.path, file, {
            cacheControl: '3600',
            upsert: false,
          });

        if (!uploadError) {
          const { data: urlData } = supabase.storage
            .from(target.bucket)
            .getPublicUrl(target.path);

          if (urlData?.publicUrl) {
            publicUrl = urlData.publicUrl;
            uploadSuccess = true;
            break;
          }
        } else {
          lastErrorMsg = uploadError.message;
          console.warn(`Storage upload attempt failed for ${target.bucket}/${target.path}:`, uploadError);
        }
      }

      if (!uploadSuccess) {
        throw new Error(lastErrorMsg || 'Failed to upload video to storage bucket. Please check Supabase storage settings or paste direct URL.');
      }

      setCreateVideoProgress(100);
      setServiceForm(prev => ({ ...prev, video_url: publicUrl }));
      toast.success('Video uploaded successfully!');
    } catch (err) {
      console.error('Video upload error:', err);
      toast.error(err.message || 'Failed to upload video file');
    } finally {
      setIsUploadingCreateVideo(false);
      setCreateVideoProgress(0);
      if (createFileInputRef.current) {
        createFileInputRef.current.value = '';
      }
    }
  };

  const debouncedSearch = useDebounce(serviceSearch, 300);

  const filteredServices = useMemo(() => {
    if (!debouncedSearch) {
      // When not searching, maintain the order from servicesOrder
      const orderedServices = servicesOrder
        .map(id => services.find(s => s.id === id))
        .filter(Boolean);
      // Add any services that might not be in the order array (newly created)
      const unorderedServices = services.filter(s => !servicesOrder.includes(s.id));
      return [...orderedServices, ...unorderedServices];
    }
    // When searching, filter and maintain original order
    const searchLower = debouncedSearch.toLowerCase();
    return services.filter(s =>
      s.name?.toLowerCase().includes(searchLower) ||
      s.platform?.toLowerCase().includes(searchLower) ||
      s.service_type?.toLowerCase().includes(searchLower)
    );
  }, [services, debouncedSearch, servicesOrder]);

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = servicesOrder.indexOf(active.id);
      const newIndex = servicesOrder.indexOf(over.id);
      const newOrder = arrayMove(servicesOrder, oldIndex, newIndex);
      setServicesOrder(newOrder);

      // Update the order in the database
      reorderServices.mutate(newOrder);
    }
  }, [servicesOrder, reorderServices]);

  const handleCreateService = useCallback(async (e) => {
    e.preventDefault();
    try {
      const autoCompleteFields = normalizeAutoCompleteFields(serviceForm);
      await createService.mutateAsync({
        platform: serviceForm.platform,
        service_type: serviceForm.service_type,
        name: serviceForm.name,
        rate: parseFloat(serviceForm.rate),
        rate_unit: parseInt(serviceForm.rate_unit) || 1000,
        min_quantity: parseInt(serviceForm.min_quantity),
        max_quantity: parseInt(serviceForm.max_quantity),
        description: serviceForm.description || null,
        video_url: serviceForm.video_url?.trim() || null,
        post_order_video_enabled: Boolean(serviceForm.post_order_video_enabled),
        post_order_video_url: serviceForm.post_order_video_url?.trim() || null,
        post_order_video_title: serviceForm.post_order_video_title?.trim() || null,
        ...autoCompleteFields,
        smmgen_service_id: serviceForm.smmgen_service_id || null,
        smmcost_service_id: serviceForm.smmcost_service_id ? parseInt(serviceForm.smmcost_service_id, 10) : null,
        jbsmmpanel_service_id: serviceForm.jbsmmpanel_service_id ? parseInt(serviceForm.jbsmmpanel_service_id, 10) : null,
        worldofsmm_service_id: serviceForm.worldofsmm_service_id || null,
        g1618_service_id: serviceForm.g1618_service_id || null,
        oldsmm_service_id: serviceForm.oldsmm_service_id || null,
        apiowner_service_id: serviceForm.apiowner_service_id || null,
        tiksta_service_id: serviceForm.tiksta_service_id || null,
        smmraja_service_id: serviceForm.smmraja_service_id || null,
        smmtake_service_id: serviceForm.smmtake_service_id || null,
        quickmedia_service_id: serviceForm.quickmedia_service_id || null,
        custom_provider_service_ids: serviceForm.custom_provider_service_ids || {},
        is_combo: serviceForm.is_combo || false,
        combo_service_ids: serviceForm.is_combo && serviceForm.combo_service_ids.length > 0
          ? serviceForm.combo_service_ids
          : null,
        combo_smmgen_service_ids: serviceForm.is_combo && serviceForm.combo_smmgen_service_ids.length > 0
          ? serviceForm.combo_smmgen_service_ids
          : null,
        seller_only: serviceForm.seller_only || false,
        enabled: Boolean(serviceForm.enabled !== false)
      });

      setServiceForm({
        platform: '',
        service_type: '',
        name: '',
        rate: '',
        rate_unit: '1000',
        min_quantity: '',
        max_quantity: '',
        description: '',
        video_url: '',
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
        is_combo: false,
        combo_service_ids: [],
        combo_smmgen_service_ids: [],
        seller_only: false,
        enabled: true
      });
    } catch (error) {
      if (error?.message?.includes('Auto-complete time')) {
        toast.error(error.message);
      }
      // Other errors handled by mutation
    }
  }, [serviceForm, createService]);

  const handleUpdateService = useCallback(async (serviceId, updates) => {
    try {
      await updateService.mutateAsync({ serviceId, updates });
      setEditingService(null);
    } catch (error) {
      if (error?.message?.includes('Auto-complete time')) {
        toast.error(error.message);
      }
      // Other errors handled by mutation
    }
  }, [updateService]);

  const handleToggleService = useCallback(async (serviceId, currentEnabled) => {
    try {
      await updateService.mutateAsync({
        serviceId,
        updates: { enabled: !currentEnabled }
      });
    } catch (error) {
      if (error?.message?.includes('Auto-complete time')) {
        toast.error(error.message);
      }
      // Other errors handled by mutation
    }
  }, [updateService]);

  const handleToggleTelegram = useCallback(async (serviceId, currentSendToTelegram) => {
    try {
      await updateService.mutateAsync({
        serviceId,
        updates: { send_to_telegram: !currentSendToTelegram }
      });
      toast.success(!currentSendToTelegram ? 'Service routed to Telegram bot' : 'Service unrouted from Telegram bot');
    } catch (error) {
      toast.error('Failed to update Telegram routing');
    }
  }, [updateService]);

  const handleTogglePC = useCallback(async (serviceId, currentSendToPC) => {
    try {
      await updateService.mutateAsync({
        serviceId,
        updates: { send_to_pc: !currentSendToPC }
      });
      toast.success(!currentSendToPC ? 'Service routed to PC automation' : 'Service unrouted from PC automation');
    } catch (error) {
      toast.error('Failed to update PC automation routing');
    }
  }, [updateService]);

  const handleDeleteService = useCallback(async (serviceId) => {
    const service = services.find(s => s.id === serviceId);
    if (!service) return;

    // Check if there are any orders using this service
    const { data: ordersUsingService } = await queryClient.fetchQuery({
      queryKey: ['admin', 'orders'],
      queryFn: async () => {
        const { supabase } = await import('@/lib/supabase');
        const { data } = await supabase
          .from('orders')
          .select('id')
          .eq('service_id', serviceId);
        return data || [];
      }
    });

    const orderCount = ordersUsingService?.length || 0;
    if (orderCount > 0) {
      const confirmMessage = `Warning: This service has ${orderCount} order${orderCount === 1 ? '' : 's'} associated with it. Deleting this service will also delete all associated orders. Are you sure you want to continue?`;
      if (!confirm(confirmMessage)) {
        return;
      }
    } else {
      if (!confirm('Are you sure you want to delete this service? This action cannot be undone.')) {
        return;
      }
    }

    try {
      await deleteService.mutateAsync(serviceId);
    } catch (error) {
      if (error?.message?.includes('Auto-complete time')) {
        toast.error(error.message);
      }
      // Other errors handled by mutation
    }
  }, [services, deleteService, queryClient]);

  const handleRefresh = useCallback(() => {
    refetch();
  }, [refetch]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        {/* Add Service Form Skeleton */}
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
            <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
            <div className="h-10 bg-gray-200 rounded animate-pulse"></div>
            <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
          </div>
        </div>

        {/* Services List Skeleton */}
        <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="flex items-center gap-4">
              <div className="h-8 w-32 bg-gray-200 rounded animate-pulse"></div>
              <div className="h-9 w-24 bg-gray-200 rounded animate-pulse"></div>
            </div>
            <div className="flex-1 h-10 bg-gray-200 rounded animate-pulse"></div>
          </div>
          <div className="space-y-4">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="p-4 rounded-xl bg-white/50 border-2 border-gray-200">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div className="flex-1 space-y-2">
                    <div className="h-6 w-64 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-4 w-48 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-4 w-56 bg-gray-200 rounded animate-pulse"></div>
                  </div>
                  <div className="flex gap-2">
                    <div className="h-9 w-9 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-9 w-9 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-9 w-9 bg-gray-200 rounded animate-pulse"></div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Add Service Form */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-8 shadow-sm">
        <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-6">Add New Service</h2>
        <form onSubmit={handleCreateService} className="space-y-5">
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <Label>Platform</Label>
              <Select value={serviceForm.platform} onValueChange={(value) => setServiceForm({ ...serviceForm, platform: value })}>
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
                  <SelectItem value="spotify">Spotify</SelectItem>
                  <SelectItem value="audiomark">Audio Mark</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Service Type</Label>
              <Input
                placeholder="e.g., followers, likes"
                value={serviceForm.service_type}
                onChange={(e) => setServiceForm({ ...serviceForm, service_type: e.target.value })}
                required
              />
            </div>
          </div>
          <div>
            <Label>Service Name</Label>
            <Input
              placeholder="e.g., Instagram Followers - High Quality"
              value={serviceForm.name}
              onChange={(e) => setServiceForm({ ...serviceForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid md:grid-cols-4 gap-4">
            <div>
              <Label>Rate</Label>
              <Input
                type="number"
                step="0.01"
                placeholder="5.00"
                value={serviceForm.rate}
                onChange={(e) => setServiceForm({ ...serviceForm, rate: e.target.value })}
                required
              />
            </div>
            <div>
              <Label>Rate Unit</Label>
              <Input
                type="number"
                min="1"
                placeholder="1000"
                value={serviceForm.rate_unit}
                onChange={(e) => setServiceForm({ ...serviceForm, rate_unit: e.target.value })}
                required
              />
              <p className="text-xs text-gray-500 mt-1">Per quantity (e.g., 1000, 500, 100)</p>
            </div>
            <div>
              <Label>Min Quantity</Label>
              <Input
                type="number"
                placeholder="100"
                value={serviceForm.min_quantity}
                onChange={(e) => setServiceForm({ ...serviceForm, min_quantity: e.target.value })}
                required
              />
            </div>
            <div>
              <Label>Max Quantity</Label>
              <Input
                type="number"
                placeholder="10000"
                value={serviceForm.max_quantity}
                onChange={(e) => setServiceForm({ ...serviceForm, max_quantity: e.target.value })}
                required
              />
            </div>
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <Label>Description</Label>
              <span className="text-xs text-gray-500">Supports markdown **bold**, *italic*, and `[video]` tag</span>
            </div>
            <Textarea
              placeholder="Service instructions and details. You can insert [video] anywhere to position the video guide card."
              value={serviceForm.description}
              onChange={(e) => setServiceForm({ ...serviceForm, description: e.target.value })}
              rows={4}
              className="resize-y"
            />
          </div>

          {/* Video Guide Section */}
          <div className="p-4 border-2 border-purple-200/80 rounded-xl bg-purple-50/40 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-purple-600 text-white rounded-lg">
                  <Video className="w-4 h-4" />
                </div>
                <div>
                  <Label className="text-sm font-semibold text-purple-950">Service Video Guide</Label>
                  <p className="text-xs text-purple-700">Attach a video tutorial to display the "Watch Video Guide" card in description</p>
                </div>
              </div>
              {serviceForm.video_url && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 border border-green-300">
                  <CheckCircle className="w-3.5 h-3.5" />
                  Video Active
                </span>
              )}
            </div>

            {/* Upload and URL input */}
            <div className="grid md:grid-cols-2 gap-3 pt-1">
              <div>
                <Label className="text-xs font-medium text-gray-700 mb-1 block">Upload Video File</Label>
                <input
                  type="file"
                  ref={createFileInputRef}
                  accept="video/mp4,video/quicktime,video/webm,video/mkv"
                  onChange={handleCreateVideoUpload}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={isUploadingCreateVideo}
                  onClick={() => createFileInputRef.current?.click()}
                  className="w-full bg-white border-purple-200 hover:bg-purple-100/60 text-purple-900 flex items-center justify-center gap-2"
                >
                  {isUploadingCreateVideo ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-purple-600" />
                      <span>Uploading video ({createVideoProgress}%)...</span>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-4 h-4 text-purple-600" />
                      <span>Choose Video File (.mp4, .mov)</span>
                    </>
                  )}
                </Button>
              </div>

              <div>
                <Label className="text-xs font-medium text-gray-700 mb-1 block">Or Paste Video URL</Label>
                <div className="flex gap-2">
                  <Input
                    placeholder="https://.../video.mp4"
                    value={serviceForm.video_url || ''}
                    onChange={(e) => setServiceForm({ ...serviceForm, video_url: e.target.value })}
                    className="bg-white text-xs"
                  />
                  {serviceForm.video_url && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setServiceForm({ ...serviceForm, video_url: '' })}
                      className="text-red-600 hover:bg-red-50 border-red-200 px-2.5 shrink-0"
                      title="Remove video"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Live Preview if video is set */}
            {serviceForm.video_url && (
              <div className="pt-2 border-t border-purple-200/60">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-900 mb-1.5">
                  Live Customer Preview:
                </p>
                <div className="bg-white p-3 rounded-xl border border-purple-100 shadow-inner">
                  <ServiceVideoGuideCard
                    videoUrl={serviceForm.video_url}
                    serviceName={serviceForm.name}
                  />
                </div>
              </div>
            )}
          </div>

          <PostOrderVideoConfigCard
            enabled={serviceForm.post_order_video_enabled}
            videoUrl={serviceForm.post_order_video_url}
            videoTitle={serviceForm.post_order_video_title}
            onChange={(next) => setServiceForm((prev) => applyPostOrderVideoChange(prev, next))}
            folder="post-order-videos/services"
            description="Automatically plays after a customer places an order for this service. Cannot be closed until 90% is watched."
          />

          <AutoCompleteConfigCard
            enabled={serviceForm.auto_complete_enabled}
            minutes={serviceForm.auto_complete_minutes}
            hasProvider={hasExternalProviderConfigured(serviceForm)}
            onChange={(next) => setServiceForm((prev) => ({ ...prev, ...next }))}
          />
          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <Label>SMMGen Service ID</Label>
              <Input
                placeholder="SMMGen API service ID (optional)"
                value={serviceForm.smmgen_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, smmgen_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the SMMGen API service ID for integration</p>
            </div>
            <div>
              <Label>SMMCost Service ID</Label>
              <Input
                type="number"
                placeholder="SMMCost API service ID (optional)"
                value={serviceForm.smmcost_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, smmcost_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the SMMCost API service ID for integration</p>
            </div>
            <div>
              <Label>JB SMM Panel Service ID</Label>
              <Input
                type="number"
                placeholder="JB SMM Panel API service ID (optional)"
                value={serviceForm.jbsmmpanel_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, jbsmmpanel_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the JB SMM Panel API service ID for integration</p>
            </div>
            <div>
              <Label>World of SMM Service ID</Label>
              <Input
                placeholder="World of SMM API service ID (optional)"
                value={serviceForm.worldofsmm_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, worldofsmm_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the World of SMM API service ID for integration</p>
            </div>
            <div>
              <Label>G1618 Service ID</Label>
              <Input
                placeholder="G1618 API service ID (optional)"
                value={serviceForm.g1618_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, g1618_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the G1618 API service ID for integration</p>
            </div>
            <div>
              <Label>OldSMM Service ID</Label>
              <Input
                placeholder="OldSMM API service ID (optional)"
                value={serviceForm.oldsmm_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, oldsmm_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the OldSMM API service ID for integration</p>
            </div>
            <div>
              <Label>ApiOwner Service ID</Label>
              <Input
                placeholder="ApiOwner API service ID (optional)"
                value={serviceForm.apiowner_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, apiowner_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the ApiOwner API service ID for integration</p>
            </div>
            <div>
              <Label>Tiksta Service ID</Label>
              <Input
                placeholder="Tiksta API service ID (optional)"
                value={serviceForm.tiksta_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, tiksta_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the Tiksta API service ID for integration</p>
            </div>
            <div>
              <Label>SMM Raja Service ID</Label>
              <Input
                placeholder="SMM Raja API service ID (optional)"
                value={serviceForm.smmraja_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, smmraja_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the SMM Raja API service ID for integration</p>
            </div>
            <div>
              <Label>SMM Take Service ID</Label>
              <Input
                placeholder="SMM Take API service ID (optional)"
                value={serviceForm.smmtake_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, smmtake_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the SMM Take API service ID for integration</p>
            </div>
            <div>
              <Label>QuickMedia Service ID</Label>
              <Input
                placeholder="QuickMedia API service ID (optional)"
                value={serviceForm.quickmedia_service_id}
                onChange={(e) => setServiceForm({ ...serviceForm, quickmedia_service_id: e.target.value })}
              />
              <p className="text-xs text-gray-500 mt-1">Enter the QuickMedia API service ID for integration</p>
            </div>
            {dynamicProviders.map(dp => (
              <div key={dp.id}>
                <Label>{dp.name} Service ID</Label>
                <Input
                  placeholder={`${dp.name} API service ID (optional)`}
                  value={serviceForm.custom_provider_service_ids?.[dp.slug] || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setServiceForm(prev => ({
                      ...prev,
                      custom_provider_service_ids: {
                        ...(prev.custom_provider_service_ids || {}),
                        [dp.slug]: val
                      }
                    }));
                  }}
                />
                <p className="text-xs text-gray-500 mt-1">Enter the {dp.name} API service ID for integration</p>
              </div>
            ))}
          </div>

          {/* Combo Service Options */}
          <div className="space-y-4 p-4 border border-gray-200 rounded-lg bg-gray-50">
            <div className="flex items-center space-x-2">
              <input
                type="checkbox"
                id="is_combo"
                checked={serviceForm.is_combo}
                onChange={(e) => setServiceForm({ ...serviceForm, is_combo: e.target.checked })}
                className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
              />
              <Label htmlFor="is_combo" className="text-sm font-medium text-gray-900">
                This is a combo service (combines multiple services)
              </Label>
            </div>

            {serviceForm.is_combo && (
              <div className="space-y-3 mt-3">
                <div>
                  <Label className="text-sm font-medium">Component Services</Label>
                  <p className="text-xs text-gray-500 mb-2">Select the services to include in this combo</p>
                  <div className="max-h-60 overflow-y-auto border border-gray-200 rounded p-2 bg-white space-y-2">
                    {services.filter(s => !s.is_combo).map((sItem) => {
                      const normalizedIds = normalizeComboServices(serviceForm.combo_service_ids);
                      const isSelected = normalizedIds.some(item => item.id === sItem.id);
                      const componentItem = normalizedIds.find(item => item.id === sItem.id);
                      const customRate = componentItem ? componentItem.combo_rate : null;

                      return (
                        <div key={sItem.id} className="flex flex-col md:flex-row md:items-center justify-between py-2 border-b border-gray-100 last:border-0 gap-2">
                          <div className="flex items-center space-x-2">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                let updated;
                                if (e.target.checked) {
                                  updated = [...normalizedIds, { id: sItem.id, combo_rate: sItem.rate }];
                                } else {
                                  updated = normalizedIds.filter(item => item.id !== sItem.id);
                                }
                                setServiceForm({
                                  ...serviceForm,
                                  combo_service_ids: updated
                                });
                              }}
                              className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
                            />
                            <Label className="text-sm text-gray-700">
                              {sItem.name} ({sItem.platform} - ₵{sItem.rate}/{sItem.rate_unit || 1000})
                            </Label>
                          </div>
                          {isSelected && (
                            <div className="flex items-center space-x-2 pl-6 md:pl-0">
                              <span className="text-xs text-gray-500">Combo rate:</span>
                              <input
                                type="number"
                                step="0.01"
                                value={customRate !== null && customRate !== undefined ? customRate : ''}
                                placeholder={sItem.rate}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const updated = normalizedIds.map(item => 
                                    item.id === sItem.id 
                                      ? { ...item, combo_rate: val === '' ? null : parseFloat(val) } 
                                      : item
                                  );
                                  setServiceForm({
                                    ...serviceForm,
                                    combo_service_ids: updated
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

                {serviceForm.is_combo && serviceForm.combo_service_ids && serviceForm.combo_service_ids.length > 0 && (
                  <div className="flex items-center justify-between p-2 bg-indigo-50 rounded border border-indigo-100 text-xs">
                    <span className="text-indigo-700 font-medium">
                      Sum of combo components: {
                        normalizeComboServices(serviceForm.combo_service_ids).reduce((sum, item) => {
                          const val = item.combo_rate !== null && item.combo_rate !== undefined ? parseFloat(item.combo_rate) : 0;
                          return sum + (isNaN(val) ? 0 : val);
                        }, 0).toFixed(2)
                      } GHS
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const sum = normalizeComboServices(serviceForm.combo_service_ids).reduce((sum, item) => {
                          const val = item.combo_rate !== null && item.combo_rate !== undefined ? parseFloat(item.combo_rate) : 0;
                          return sum + (isNaN(val) ? 0 : val);
                        }, 0);
                        setServiceForm({ ...serviceForm, rate: sum.toFixed(2) });
                      }}
                      className="text-xs h-7 py-1 px-2 border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                    >
                      Apply to Total Rate
                    </Button>
                  </div>
                )}

                <div>
                  <Label className="text-sm font-medium">SMMGen Service IDs (comma-separated)</Label>
                  <Input
                    placeholder="123, 456 (one for each component service)"
                    value={serviceForm.combo_smmgen_service_ids?.join(', ') || ''}
                    onChange={(e) => {
                      const ids = e.target.value.split(',').map(id => id.trim()).filter(id => id);
                      setServiceForm({ ...serviceForm, combo_smmgen_service_ids: ids });
                    }}
                    className="mt-1"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Enter SMMGen service IDs in the same order as component services
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Seller-Only Service Option */}
          <div className="flex items-center space-x-2 p-4 border border-gray-200 rounded-lg bg-yellow-50">
            <input
              type="checkbox"
              id="seller_only"
              checked={serviceForm.seller_only}
              onChange={(e) => setServiceForm({ ...serviceForm, seller_only: e.target.checked })}
              className="w-4 h-4 text-yellow-600 border-gray-300 rounded focus:ring-yellow-500"
            />
            <Label htmlFor="seller_only" className="text-sm font-medium text-gray-900">
              Seller-only service (only visible to users with seller or admin role)
            </Label>
          </div>

          {/* Enabled Service Option */}
          <div className="flex items-center space-x-2 p-4 border border-gray-200 rounded-lg bg-green-50">
            <input
              type="checkbox"
              id="enabled"
              checked={Boolean(serviceForm.enabled !== false)}
              onChange={(e) => {
                const newEnabled = e.target.checked;
                setServiceForm({ ...serviceForm, enabled: newEnabled });
              }}
              className="w-4 h-4 text-green-600 border-gray-300 rounded focus:ring-green-500"
            />
            <Label htmlFor="enabled" className="text-sm font-medium text-gray-900">
              Enabled (service is visible to users)
            </Label>
          </div>

          <Button
            type="submit"
            disabled={createService.isPending}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white h-11 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            {createService.isPending ? 'Creating...' : 'Create Service'}
          </Button>
        </form>
      </div>

      {/* Services List */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row gap-4 mb-6">
          <div className="flex items-center gap-4">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">All Services</h2>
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
              placeholder="Search services..."
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              className="pl-10"
            />
          </div>
        </div>
        {filteredServices.length === 0 ? (
          <p className="text-gray-600 text-center py-8">No services found</p>
        ) : debouncedSearch ? (
          // When searching, show services without drag and drop
          <div className="space-y-4">
            {filteredServices.map((service) => (
              <div
                key={service.id}
                className={`p-4 rounded-xl transition-all ${service.enabled === false
                  ? 'bg-gray-100/50 border-2 border-gray-300 opacity-75'
                  : 'bg-white/50 border-2 border-green-200'
                  }`}
              >
                {editingService?.id === service.id ? (
                  <ServiceEditForm
                    service={service}
                    services={services}
                    onSave={(updates) => handleUpdateService(service.id, updates)}
                    onCancel={() => setEditingService(null)}
                  />
                ) : (
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          {service.enabled !== false ? (
                            <div className="w-3 h-3 rounded-full bg-green-500 animate-pulse"></div>
                          ) : (
                            <div className="w-3 h-3 rounded-full bg-red-500"></div>
                          )}
                          <p className={`font-medium ${service.enabled === false ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                            {service.name}
                          </p>
                        </div>
                        {service.enabled !== false ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 text-xs font-medium rounded-full border border-green-300">
                            <CheckCircle className="w-3 h-3" />
                            Enabled
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 text-red-700 text-xs font-medium rounded-full border border-red-300">
                            <PowerOff className="w-3 h-3" />
                            Disabled
                          </span>
                        )}
                        {service.is_combo && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-700 text-xs font-medium rounded-full">
                            <Layers className="w-3 h-3" />
                            Combo
                          </span>
                        )}
                        {service.seller_only && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-100 text-yellow-700 text-xs font-medium rounded-full">
                            Seller Only
                          </span>
                        )}
                        {service.send_to_telegram && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-100 text-sky-700 text-xs font-medium rounded-full border border-sky-300">
                            <Send className="w-3 h-3" />
                            Telegram Bot
                          </span>
                        )}
                        {service.send_to_pc && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-700 text-xs font-medium rounded-full border border-indigo-300">
                            <Laptop className="w-3 h-3" />
                            Send to PC
                          </span>
                        )}
                      </div>
                      <p className={`text-sm ${service.enabled === false ? 'text-gray-400' : 'text-gray-600'}`}>
                        {service.platform} • {service.service_type}
                      </p>
                      <p className={`text-sm ${service.enabled === false ? 'text-gray-400' : 'text-gray-600'}`}>
                        Rate: ₵{service.rate}/{service.rate_unit || 1000} • Qty: {service.min_quantity}-{service.max_quantity}
                      </p>
                      {service.is_combo && service.combo_service_ids && (
                        <p className="text-xs text-purple-600 mt-1">
                          Includes {service.combo_service_ids.length} service{service.combo_service_ids.length !== 1 ? 's' : ''}
                        </p>
                      )}
                      {(service.smmgen_service_id || service.smmcost_service_id || service.jbsmmpanel_service_id || service.worldofsmm_service_id || service.g1618_service_id || service.oldsmm_service_id || service.apiowner_service_id || service.tiksta_service_id || service.smmraja_service_id || service.smmtake_service_id || service.quickmedia_service_id || (service.custom_provider_service_ids && Object.values(service.custom_provider_service_ids).some(Boolean))) && (
                        <div className="flex flex-wrap gap-2 text-xs text-gray-500 mt-1">
                          {service.smmgen_service_id && (
                            <span>SMMGen ID: {service.smmgen_service_id}</span>
                          )}
                          {service.smmcost_service_id && (
                            <span>SMMCost ID: {service.smmcost_service_id}</span>
                          )}
                          {service.jbsmmpanel_service_id && (
                            <span>JB SMM Panel ID: {service.jbsmmpanel_service_id}</span>
                          )}
                          {service.worldofsmm_service_id && (
                            <span>World of SMM ID: {service.worldofsmm_service_id}</span>
                          )}
                          {service.g1618_service_id && (
                            <span>G1618 ID: {service.g1618_service_id}</span>
                          )}
                          {service.oldsmm_service_id && (
                            <span>OldSMM ID: {service.oldsmm_service_id}</span>
                          )}
                          {service.apiowner_service_id && (
                            <span>ApiOwner ID: {service.apiowner_service_id}</span>
                          )}
                          {service.tiksta_service_id && (
                            <span>Tiksta ID: {service.tiksta_service_id}</span>
                          )}
                          {service.smmraja_service_id && (
                            <span>SMM Raja ID: {service.smmraja_service_id}</span>
                          )}
                          {service.smmtake_service_id && (
                            <span>SMM Take ID: {service.smmtake_service_id}</span>
                          )}
                          {service.quickmedia_service_id && (
                            <span>QuickMedia ID: {service.quickmedia_service_id}</span>
                          )}
                          {service.custom_provider_service_ids && typeof service.custom_provider_service_ids === 'object' && Object.entries(service.custom_provider_service_ids).map(([slug, sid]) => sid ? (
                            <span key={slug} className="capitalize">{slug} ID: {sid}</span>
                          ) : null)}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        onClick={() => handleToggleTelegram(service.id, service.send_to_telegram === true)}
                        variant={service.send_to_telegram === true ? "default" : "outline"}
                        size="sm"
                        className={service.send_to_telegram === true ? "bg-sky-600 hover:bg-sky-700 text-white" : "text-gray-600 hover:text-sky-600"}
                        title={service.send_to_telegram === true ? "Disable Telegram routing" : "Route orders to Telegram bot"}
                        disabled={updateService.isPending}
                      >
                        <Send className="w-4 h-4" />
                      </Button>
                      <Button
                        onClick={() => handleTogglePC(service.id, service.send_to_pc === true)}
                        variant={service.send_to_pc === true ? "default" : "outline"}
                        size="sm"
                        className={service.send_to_pc === true ? "bg-indigo-600 hover:bg-indigo-700 text-white" : "text-gray-600 hover:text-indigo-600"}
                        title={service.send_to_pc === true ? "Disable PC automation routing" : "Route orders to PC automation"}
                        disabled={updateService.isPending}
                      >
                        <Laptop className="w-4 h-4" />
                      </Button>
                      <Button
                        onClick={() => handleToggleService(service.id, service.enabled === true)}
                        variant={service.enabled === true ? "outline" : "default"}
                        size="sm"
                        className={service.enabled === true ? "" : "bg-green-600 hover:bg-green-700 text-white"}
                        title={service.enabled === true ? "Disable service" : "Enable service"}
                        disabled={updateService.isPending}
                      >
                        {service.enabled === true ? (
                          <PowerOff className="w-4 h-4" />
                        ) : (
                          <Power className="w-4 h-4" />
                        )}
                      </Button>
                      <Button
                        onClick={() => setEditingService(service)}
                        variant="outline"
                        size="sm"
                      >
                        <Edit className="w-4 h-4" />
                      </Button>
                      <Button
                        onClick={() => handleDeleteService(service.id)}
                        variant="destructive"
                        size="sm"
                        disabled={deleteService.isPending}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          // When not searching, enable drag and drop
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={filteredServices.map(s => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-4">
                {filteredServices.map((service) => (
                  <SortableServiceItem
                    key={service.id}
                    service={service}
                    services={services}
                    editingService={editingService}
                    onEdit={setEditingService}
                    onToggle={handleToggleService}
                    onToggleTelegram={handleToggleTelegram}
                    onTogglePC={handleTogglePC}
                    onDelete={handleDeleteService}
                    updateServicePending={updateService.isPending}
                    deleteServicePending={deleteService.isPending}
                    onSave={(updates) => handleUpdateService(service.id, updates)}
                    onCancel={() => setEditingService(null)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  );
});

AdminServices.displayName = 'AdminServices';

export default AdminServices;

