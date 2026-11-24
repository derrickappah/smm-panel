import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import Navbar from '@/components/Navbar';
import { ArrowRight, Search, X } from 'lucide-react';
import SEO from '@/components/SEO';
import PlatformIcon from '@/components/PlatformIcon';
import { generateServiceListSchema } from '@/utils/schema';
import { generatePlatformMetaTags } from '@/utils/metaTags';
import { primaryKeywords } from '@/data/keywords';
import { usePromotionPackages } from '@/hooks/useAdminPromotionPackages';
import { useServices } from '@/hooks/useDashboardData';
import { trackMetaEvent } from '@/lib/metaPixel';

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
    return result;
  }, [services, selectedPlatform, searchQuery]);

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
    <div className="min-h-screen bg-[#fafafa] text-[#171717]">
      <SEO
        title={seoData.title}
        description={seoData.description}
        keywords={seoData.keywords}
        canonical={seoData.canonical}
        structuredData={structuredData}
      />
      <Navbar user={user} onLogout={onLogout} />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 md:pt-8 pb-12">
        {/* Page header & search */}
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-medium tracking-[-0.02em] text-[#171717]">
              Services
            </h1>
            <p className="text-sm text-[#525252] mt-1">
              Social media growth rates and fixed-price bundles in GHS
            </p>
          </div>

          <div className="relative w-full md:w-80">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#737373] pointer-events-none"
              strokeWidth={1.5}
            />
            <Input
              type="text"
              placeholder="Search services or ID"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-10 pl-9 pr-9 w-full bg-white text-sm text-[#171717] placeholder:text-[#737373] border border-neutral-900/[0.1] rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.04)] focus-visible:border-indigo-600 focus-visible:ring-1 focus-visible:ring-indigo-600 transition-colors duration-150"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#737373] hover:text-[#171717] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 transition-colors duration-150"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>

        {/* Platform filter bar */}
        <div
          role="tablist"
          aria-label="Filter by platform"
          className="flex items-center gap-2 mb-8 overflow-x-auto pb-2 scrollbar-hide"
        >
          {PLATFORMS.map((platform) => {
            const isActive = selectedPlatform === platform.id;
            return (
              <button
                key={platform.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`filter-${platform.id}-btn`}
                onClick={() => setSelectedPlatform(platform.id)}
                className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-sm font-medium whitespace-nowrap border transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 ${
                  isActive
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-[#525252] border-neutral-900/[0.08] hover:bg-[#f4f4f5] hover:text-[#171717]'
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

        {/* Promotion bundles section */}
        {filteredPackages.length > 0 && (
          <section className="mb-10" aria-labelledby="promo-bundles-heading">
            <div className="flex items-baseline justify-between mb-4">
              <div className="flex items-baseline gap-2.5">
                <h2
                  id="promo-bundles-heading"
                  className="text-base font-medium text-[#171717]"
                >
                  Promotion bundles
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#737373]">
                  {filteredPackages.length}
                </span>
              </div>
              <span className="text-xs text-[#737373] hidden sm:inline">
                Fixed price, ready to order
              </span>
            </div>

            <div className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:snap-none scrollbar-hide">
              {filteredPackages.map((pkg) => (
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
                  className="group flex flex-col bg-white border border-neutral-900/[0.1] hover:border-indigo-600/40 rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.05)] cursor-pointer transition-[border-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 w-[296px] min-w-[296px] snap-start flex-shrink-0 sm:w-auto sm:min-w-0 sm:snap-none"
                >
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#f4f4f5] flex items-center justify-center shrink-0">
                        <PlatformIcon
                          platform={pkg.platform}
                          serviceName={pkg.name}
                          className="w-5 h-5 object-contain"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-[#525252] truncate">
                            {formatPlatformLabel(pkg.platform)}
                          </span>
                          <span className="text-xs text-indigo-600 font-medium">
                            Bundle
                          </span>
                        </div>
                        {pkg.api_service_id && (
                          <span className="block text-xs font-mono tabular-nums text-[#737373]">
                            #{pkg.api_service_id}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-lg font-medium tabular-nums text-[#171717] leading-tight">
                        ₵{formatPrice(pkg.price)}
                      </p>
                      <p className="text-xs text-[#737373] mt-0.5">
                        Fixed price
                      </p>
                    </div>
                  </div>

                  <h3 className="text-[15px] font-medium text-[#171717] leading-snug mb-1.5">
                    {pkg.name}
                  </h3>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="text-[13px] text-[#525252] leading-relaxed mb-4 line-clamp-2 break-words">
                        {pkg.description || 'Fixed-quantity promotion bundle'}
                      </p>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p className="max-w-xs text-xs">
                        {pkg.description || 'Fixed-quantity promotion bundle'}
                      </p>
                    </TooltipContent>
                  </Tooltip>

                  <div className="mt-auto pt-3 border-t border-neutral-900/[0.06] flex items-center justify-between text-xs text-[#737373]">
                    <span className="font-mono tabular-nums">
                      Qty {formatQuantity(pkg.quantity)}
                    </span>
                    <ArrowRight
                      className="w-4 h-4 text-[#737373] group-hover:text-[#171717] group-hover:translate-x-0.5 transition-[color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      strokeWidth={1.5}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Services catalog */}
        {loading ? (
          <div className="py-20 text-center">
            <div className="h-6 w-6 rounded-full border-2 border-neutral-900/[0.12] border-t-indigo-600 animate-spin mx-auto" />
            <p className="text-sm text-[#737373] mt-3">Loading services</p>
          </div>
        ) : filteredServices.length === 0 && filteredPackages.length === 0 ? (
          <div className="bg-white border border-neutral-900/[0.08] rounded-xl p-12 text-center shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            {searchQuery.trim() ? (
              <>
                <p className="text-sm text-[#525252] mb-4">
                  No services match &ldquo;{searchQuery.trim()}&rdquo;
                </p>
                <Button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="h-9 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors duration-150"
                >
                  Clear search
                </Button>
              </>
            ) : (
              <p className="text-sm text-[#525252]">
                No services listed for this platform yet
              </p>
            )}
          </div>
        ) : (
          filteredServices.length > 0 && (
            <section aria-labelledby="service-rates-heading">
              <div className="flex items-baseline justify-between mb-4">
                <div className="flex items-baseline gap-2.5">
                  <h2
                    id="service-rates-heading"
                    className="text-base font-medium text-[#171717]"
                  >
                    Service rates
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-[#737373]">
                    {filteredServices.length}
                  </span>
                </div>
                <span className="text-xs text-[#737373] hidden sm:inline">
                  Select a service to place an order
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredServices.map((service) => (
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
                    className="group flex flex-col bg-white border border-neutral-900/[0.08] hover:border-neutral-900/[0.18] rounded-xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.05)] cursor-pointer transition-[border-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
                  >
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#f4f4f5] flex items-center justify-center shrink-0">
                          <PlatformIcon
                            platform={service.platform}
                            serviceName={service.name}
                            className="w-5 h-5 object-contain"
                          />
                        </div>
                        <div className="min-w-0">
                          <span className="block text-xs font-medium text-[#525252] truncate">
                            {formatPlatformLabel(service.platform)}
                          </span>
                          {service.api_service_id && (
                            <span className="block text-xs font-mono tabular-nums text-[#737373]">
                              #{service.api_service_id}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-lg font-medium tabular-nums text-[#171717] leading-tight">
                          ₵{formatPrice(service.rate)}
                        </p>
                        <p className="text-xs text-[#737373] mt-0.5 tabular-nums">
                          per {(service.rate_unit || 1000).toLocaleString()}
                        </p>
                      </div>
                    </div>

                    <h3 className="text-[15px] font-medium text-[#171717] leading-snug mb-1.5">
                      {service.name}
                    </h3>

                    {service.description && (
                      <p className="text-[13px] text-[#525252] leading-relaxed mb-4 line-clamp-2">
                        {service.description}
                      </p>
                    )}

                    <div className="mt-auto pt-3 border-t border-neutral-900/[0.06] flex items-center justify-between text-xs text-[#737373]">
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span>Min {service.min_quantity.toLocaleString()}</span>
                        <span>Max {service.max_quantity.toLocaleString()}</span>
                      </div>
                      <ArrowRight
                        className="w-4 h-4 text-[#737373] group-hover:text-[#171717] group-hover:translate-x-0.5 transition-[color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        strokeWidth={1.5}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )
        )}
      </main>
    </div>
  );
};

export default ServicesPage;
