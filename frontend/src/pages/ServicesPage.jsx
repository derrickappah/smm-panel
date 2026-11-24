import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import Navbar from '@/components/Navbar';
import { ArrowRight, ArrowUpDown, Search, X } from 'lucide-react';
import SEO from '@/components/SEO';
import PlatformIcon from '@/components/PlatformIcon';
import { generateServiceListSchema } from '@/utils/schema';
import { generatePlatformMetaTags } from '@/utils/metaTags';
import { primaryKeywords } from '@/data/keywords';
import { usePromotionPackages } from '@/hooks/useAdminPromotionPackages';
import { useServices } from '@/hooks/useDashboardData';
import { trackMetaEvent } from '@/lib/metaPixel';
import './ServicesPage.css';

const PLATFORMS = [
  { id: 'all', name: 'All' },
  { id: 'instagram', name: 'Instagram' },
  { id: 'tiktok', name: 'TikTok' },
  { id: 'youtube', name: 'YouTube' },
  { id: 'facebook', name: 'Facebook' },
  { id: 'twitter', name: 'Twitter' },
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'telegram', name: 'Telegram' },
  { id: 'spotify', name: 'Spotify' },
  { id: 'snapchat', name: 'Snapchat' },
  { id: 'audiomark', name: 'Audio Mark' },
];

const SORT_OPTIONS = [
  { id: 'default', label: 'Default order' },
  { id: 'price-asc', label: 'Rate: low to high' },
  { id: 'price-desc', label: 'Rate: high to low' },
];

const formatPrice = (value) => {
  const num = Number(value);
  if (Number.isNaN(num)) return value;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatQuantity = (quantity) => {
  if (quantity >= 1000000) {
    return `${(quantity / 1000000).toFixed(1)}M`;
  }
  if (quantity >= 1000) {
    return `${(quantity / 1000).toFixed(1)}K`;
  }
  return String(quantity);
};

const formatPlatformLabel = (platform) => {
  if (!platform) return '';
  const match = PLATFORMS.find((p) => p.id === platform.toLowerCase());
  if (match) return match.name;
  return platform.charAt(0).toUpperCase() + platform.slice(1);
};

const ServicesPage = ({ user, onLogout }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: services = [], isLoading: loading } = useServices();
  const { data: promotionPackages = [] } = usePromotionPackages();
  const [selectedPlatform, setSelectedPlatform] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('default');

  // Sliding tab indicator refs & measurement
  const tabsContainerRef = useRef(null);
  const tabRefs = useRef({});
  const [indicatorStyle, setIndicatorStyle] = useState({ left: 0, width: 0, ready: false });

  const updateIndicator = useCallback(() => {
    const activeEl = tabRefs.current[selectedPlatform];
    const containerEl = tabsContainerRef.current;
    if (!activeEl || !containerEl) return;
    setIndicatorStyle({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
      ready: true,
    });
  }, [selectedPlatform]);

  useLayoutEffect(() => {
    updateIndicator();
  }, [updateIndicator]);

  useEffect(() => {
    window.addEventListener('resize', updateIndicator);
    return () => window.removeEventListener('resize', updateIndicator);
  }, [updateIndicator]);

  // Get platform from URL query if present
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const platformParam = params.get('platform');
    if (
      platformParam &&
      ['instagram', 'tiktok', 'youtube', 'facebook', 'twitter', 'whatsapp', 'telegram', 'spotify', 'snapchat', 'audiomark'].includes(
        platformParam.toLowerCase()
      )
    ) {
      setSelectedPlatform(platformParam.toLowerCase());
    }
  }, [location.search]);

  useEffect(() => {
    trackMetaEvent('ViewContent', {
      content_name: 'Services Catalog',
      content_category: selectedPlatform,
    });
  }, [selectedPlatform]);

  useEffect(() => {
    if (searchQuery.trim().length >= 3) {
      const timer = setTimeout(() => {
        trackMetaEvent('Search', {
          search_string: searchQuery.trim(),
        });
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [searchQuery]);

  const filteredServices = useMemo(() => {
    let result =
      selectedPlatform === 'all'
        ? services
        : services.filter((s) => s.platform === selectedPlatform);

    if (searchQuery.trim() !== '') {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (s) =>
          String(s.api_service_id || '').includes(query) ||
          (s.name || '').toLowerCase().includes(query) ||
          (s.description || '').toLowerCase().includes(query) ||
          (s.platform || '').toLowerCase().includes(query)
      );
    }

    if (sortBy === 'price-asc') {
      return [...result].sort((a, b) => Number(a.rate || 0) - Number(b.rate || 0));
    }
    if (sortBy === 'price-desc') {
      return [...result].sort((a, b) => Number(b.rate || 0) - Number(a.rate || 0));
    }
    return result;
  }, [services, selectedPlatform, searchQuery, sortBy]);

  const filteredPackages = useMemo(() => {
    let result =
      selectedPlatform === 'all'
        ? promotionPackages
        : promotionPackages.filter((p) => p.platform === selectedPlatform);

    if (searchQuery.trim() !== '') {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (p) =>
          String(p.api_service_id || '').includes(query) ||
          (p.name || '').toLowerCase().includes(query) ||
          (p.description || '').toLowerCase().includes(query) ||
          (p.platform || '').toLowerCase().includes(query)
      );
    }
    return result;
  }, [promotionPackages, selectedPlatform, searchQuery]);

  const cycleSort = () => {
    const currentIndex = SORT_OPTIONS.findIndex((opt) => opt.id === sortBy);
    const nextOption = SORT_OPTIONS[(currentIndex + 1) % SORT_OPTIONS.length];
    setSortBy(nextOption.id);
  };

  const activeSortLabel = SORT_OPTIONS.find((opt) => opt.id === sortBy)?.label || 'Default order';

  const handlePackageClick = (pkg) => {
    navigate('/dashboard', { state: { selectedPackageId: pkg.id } });
  };

  const handleServiceClick = (service) => {
    navigate('/dashboard', { state: { selectedServiceId: service.id } });
  };

  // Generate dynamic SEO based on selected platform
  const seoData = useMemo(() => {
    if (selectedPlatform === 'all') {
      const allKeywords = [
        ...primaryKeywords.smmPanel,
        ...primaryKeywords.instagram.slice(0, 5),
        ...primaryKeywords.tiktok.slice(0, 5),
        ...primaryKeywords.youtube.slice(0, 5),
        ...primaryKeywords.facebook.slice(0, 5),
        ...primaryKeywords.twitter.slice(0, 5),
        'SMM services',
        'social media services',
        'buy followers',
        'buy likes',
        'buy views',
      ];

      return {
        title: 'SMM Services - Instagram, TikTok, YouTube, Facebook, Twitter',
        description:
          'Browse our comprehensive SMM services for Instagram followers, TikTok views, YouTube subscribers, Facebook likes, and Twitter followers. Buy Instagram followers Ghana, TikTok views, YouTube subscribers. Competitive rates, instant delivery, secure payment.',
        keywords: allKeywords,
        canonical: '/services',
      };
    }

    const metaTags = generatePlatformMetaTags(selectedPlatform);
    return {
      title: metaTags.title,
      description: metaTags.description,
      keywords: metaTags.keywords,
      canonical: `/services?platform=${selectedPlatform}`,
    };
  }, [selectedPlatform]);

  const structuredData = useMemo(() => {
    if (services.length === 0) return null;
    return generateServiceListSchema(services);
  }, [services]);

  return (
    <div className="sp-root min-h-screen bg-[#f6f7f9] text-[#111318]">
      <SEO
        title={seoData.title}
        description={seoData.description}
        keywords={seoData.keywords}
        canonical={seoData.canonical}
        structuredData={structuredData}
      />
      <Navbar user={user} onLogout={onLogout} />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 md:pt-10 pb-16">
        {/* Editorial header + search */}
        <header className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 pb-8 border-b border-neutral-900/[0.08]">
          <div className="max-w-2xl">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-[#111318] leading-[1.08]">
              Services &amp; rate sheet
            </h1>
            <p className="text-sm sm:text-[15px] text-[#525660] mt-2 leading-relaxed">
              Live wholesale rates in Ghanaian cedis and fixed-price promotion bundles across every supported platform.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto">
            <div className="relative w-full sm:w-80">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6b707c] pointer-events-none"
                strokeWidth={1.5}
              />
              <Input
                type="text"
                placeholder="Search services or #ID"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-10 pl-10 pr-9 w-full bg-white text-sm text-[#111318] placeholder:text-[#6b707c] border border-neutral-900/[0.1] rounded-xl shadow-[0_1px_2px_rgba(17,19,24,0.04)] focus-visible:border-indigo-600 focus-visible:ring-2 focus-visible:ring-indigo-600/20 transition-colors duration-150"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#6b707c] hover:text-[#111318] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 transition-colors duration-150"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Animated sliding platform rail */}
        <div className="py-5 mb-4">
          <div
            ref={tabsContainerRef}
            role="tablist"
            aria-label="Filter by platform"
            className="relative inline-flex items-center gap-1 p-1 bg-white border border-neutral-900/[0.08] rounded-xl shadow-[0_1px_2px_rgba(17,19,24,0.03)] max-w-full overflow-x-auto scrollbar-hide"
          >
            {/* Sliding active pill */}
            <div
              aria-hidden="true"
              className="sp-tab-indicator absolute top-1 bottom-1 left-0 rounded-lg bg-[#111318] pointer-events-none"
              style={{
                transform: `translate3d(${indicatorStyle.left}px, 0, 0)`,
                width: `${indicatorStyle.width}px`,
                opacity: indicatorStyle.ready ? 1 : 0,
              }}
            />

            {PLATFORMS.map((platform) => {
              const isActive = selectedPlatform === platform.id;
              return (
                <button
                  key={platform.id}
                  ref={(el) => {
                    tabRefs.current[platform.id] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`filter-${platform.id}-btn`}
                  onClick={() => setSelectedPlatform(platform.id)}
                  className={`relative z-10 inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-1 ${
                    isActive
                      ? 'text-white'
                      : 'text-[#525660] hover:text-[#111318]'
                  }`}
                >
                  {platform.id !== 'all' && (
                    <PlatformIcon
                      platform={platform.id}
                      className="w-4 h-4 object-contain shrink-0"
                    />
                  )}
                  <span>{platform.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Featured Promotion Bundles — High-contrast dark ink strip */}
        {filteredPackages.length > 0 && (
          <section className="mb-12" aria-labelledby="promo-bundles-heading">
            <div className="flex items-baseline justify-between mb-4">
              <div className="flex items-baseline gap-2.5">
                <h2
                  id="promo-bundles-heading"
                  className="text-lg font-semibold tracking-[-0.015em] text-[#111318]"
                >
                  Promotion bundles
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#6b707c]">
                  {filteredPackages.length}
                </span>
              </div>
              <span className="text-xs text-[#6b707c] hidden sm:inline">
                Fixed-price packages, ready to order
              </span>
            </div>

            <div className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:snap-none scrollbar-hide">
              {filteredPackages.map((pkg, index) => (
                <div
                  key={`pkg-${pkg.id}`}
                  onClick={() => handlePackageClick(pkg)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handlePackageClick(pkg);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  style={{ '--sp-delay': `${Math.min(index, 5) * 45}ms` }}
                  className="sp-stagger-item sp-bundle-card group flex flex-col bg-[#111318] text-[#f5f5f7] border border-white/[0.09] rounded-2xl p-5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#f6f7f9] w-[304px] min-w-[304px] snap-start flex-shrink-0 sm:w-auto sm:min-w-0 sm:snap-none"
                >
                  <div className="flex items-start justify-between gap-3 mb-5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-white/[0.08] border border-white/[0.08] flex items-center justify-center shrink-0">
                        <PlatformIcon
                          platform={pkg.platform}
                          serviceName={pkg.name}
                          className="w-5 h-5 object-contain"
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="block text-xs font-medium text-[#d1d5db] truncate">
                          {formatPlatformLabel(pkg.platform)}
                        </span>
                        {pkg.api_service_id && (
                          <span className="block text-xs font-mono tabular-nums text-[#8e95a5]">
                            #{pkg.api_service_id}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xl font-semibold tabular-nums tracking-[-0.02em] text-white leading-none">
                        ₵{formatPrice(pkg.price)}
                      </p>
                      <p className="text-[11px] text-[#9ca3af] mt-1">
                        Fixed bundle
                      </p>
                    </div>
                  </div>

                  <h3 className="text-[15px] font-medium text-white leading-snug mb-1.5">
                    {pkg.name}
                  </h3>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="text-[13px] text-[#a1a7b5] leading-relaxed mb-5 line-clamp-2 break-words">
                        {pkg.description || 'Fixed-quantity promotion bundle'}
                      </p>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p className="max-w-xs text-xs">
                        {pkg.description || 'Fixed-quantity promotion bundle'}
                      </p>
                    </TooltipContent>
                  </Tooltip>

                  <div className="mt-auto pt-3.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 font-mono tabular-nums font-medium">
                      {formatQuantity(pkg.quantity)} units
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[#d1d5db] font-medium">
                      Order bundle
                      <ArrowRight
                        className="sp-bundle-arrow w-4 h-4 text-[#9ca3af]"
                        strokeWidth={1.5}
                      />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Service Rates — Structured interactive ledger */}
        {loading ? (
          <div className="bg-white border border-neutral-900/[0.08] rounded-2xl p-16 text-center shadow-[0_1px_2px_rgba(17,19,24,0.03)]">
            <div className="h-6 w-6 rounded-full border-2 border-neutral-900/[0.12] border-t-indigo-600 animate-spin mx-auto" />
            <p className="text-sm text-[#6b707c] mt-3">Loading rate sheet</p>
          </div>
        ) : filteredServices.length === 0 && filteredPackages.length === 0 ? (
          <div className="bg-white border border-neutral-900/[0.08] rounded-2xl p-12 text-center shadow-[0_1px_2px_rgba(17,19,24,0.03)]">
            {searchQuery.trim() ? (
              <>
                <p className="text-sm text-[#525660] mb-4">
                  No services match &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <Button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="h-9 px-4 bg-[#111318] hover:bg-[#232730] text-white text-sm font-medium rounded-lg transition-colors duration-150"
                >
                  Clear search
                </Button>
              </>
            ) : (
              <p className="text-sm text-[#525660]">
                No services listed for this platform yet
              </p>
            )}
          </div>
        ) : (
          filteredServices.length > 0 && (
            <section aria-labelledby="service-rates-heading">
              <div className="flex items-center justify-between gap-4 mb-4">
                <div className="flex items-baseline gap-2.5">
                  <h2
                    id="service-rates-heading"
                    className="text-lg font-semibold tracking-[-0.015em] text-[#111318]"
                  >
                    Service rates
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-[#6b707c]">
                    {filteredServices.length}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={cycleSort}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white border border-neutral-900/[0.08] text-xs font-medium text-[#525660] hover:text-[#111318] hover:border-neutral-900/[0.18] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-[#6b707c]" strokeWidth={1.5} />
                  <span>{activeSortLabel}</span>
                </button>
              </div>

              <div className="bg-white border border-neutral-900/[0.08] rounded-2xl shadow-[0_1px_3px_rgba(17,19,24,0.04)] overflow-hidden">
                {/* Desktop ledger column header */}
                <div className="hidden md:grid md:grid-cols-[minmax(0,1fr)_160px_140px_108px] gap-4 px-5 py-3 bg-[#fafbfc] border-b border-neutral-900/[0.07] text-xs font-medium text-[#6b707c]">
                  <span>Service</span>
                  <span className="text-right">Order limits</span>
                  <span className="text-right">Rate</span>
                  <span className="text-right">Action</span>
                </div>

                <div className="divide-y divide-neutral-900/[0.06]">
                  {filteredServices.map((service, index) => (
                    <div
                      key={service.id}
                      data-testid={`service-card-${service.id}`}
                      onClick={() => handleServiceClick(service)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleServiceClick(service);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      style={
                        index < 6
                          ? { '--sp-delay': `${index * 35}ms` }
                          : undefined
                      }
                      className={`${
                        index < 6 ? 'sp-stagger-item ' : ''
                      }sp-ledger-row group grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_160px_140px_108px] items-start md:items-center gap-3 md:gap-4 px-5 py-4 cursor-pointer focus-visible:outline-none focus-visible:bg-[#f4f5f8] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600`}
                    >
                      {/* Service identity & description */}
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#f3f4f6] border border-neutral-900/[0.06] flex items-center justify-center shrink-0 mt-0.5">
                          <PlatformIcon
                            platform={service.platform}
                            serviceName={service.name}
                            className="w-5 h-5 object-contain"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <h3 className="text-[15px] font-medium text-[#111318] leading-snug">
                              {service.name}
                            </h3>
                            {service.api_service_id && (
                              <span className="text-xs font-mono tabular-nums text-[#6b707c]">
                                #{service.api_service_id}
                              </span>
                            )}
                          </div>
                          {service.description && (
                            <p className="text-[13px] text-[#525660] leading-relaxed mt-0.5 line-clamp-1">
                              {service.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Order limits (desktop column / mobile inline) */}
                      <div className="flex items-center justify-between md:block md:text-right pl-12 md:pl-0">
                        <span className="text-xs font-mono tabular-nums text-[#525660]">
                          {service.min_quantity.toLocaleString()} – {service.max_quantity.toLocaleString()}
                        </span>

                        {/* Mobile price + arrow */}
                        <div className="flex items-center gap-2.5 md:hidden">
                          <div className="text-right">
                            <span className="text-[15px] font-semibold tabular-nums text-[#111318]">
                              ₵{formatPrice(service.rate)}
                            </span>
                            <span className="text-[11px] text-[#6b707c] ml-1 tabular-nums">
                              /{(service.rate_unit || 1000).toLocaleString()}
                            </span>
                          </div>
                          <ArrowRight
                            className="w-4 h-4 text-[#6b707c]"
                            strokeWidth={1.5}
                          />
                        </div>
                      </div>

                      {/* Rate (desktop) */}
                      <div className="hidden md:block text-right">
                        <p className="text-[15px] font-semibold tabular-nums text-[#111318] leading-tight">
                          ₵{formatPrice(service.rate)}
                        </p>
                        <p className="text-[11px] text-[#6b707c] mt-0.5 tabular-nums">
                          per {(service.rate_unit || 1000).toLocaleString()}
                        </p>
                      </div>

                      {/* Action pill (desktop) */}
                      <div className="hidden md:flex justify-end">
                        <span className="sp-ledger-cta inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-neutral-900/[0.1] bg-white text-xs font-medium text-[#111318]">
                          Order
                          <ArrowRight
                            className="sp-ledger-arrow w-3.5 h-3.5"
                            strokeWidth={1.5}
                          />
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )
        )}
      </main>
    </div>
  );
};

export default ServicesPage;
