import {
  ADMIN_SECTION_MAP,
  ADMIN_SECTION_TITLES,
  ALL_NAV_GROUPS,
  ALL_NAV_ITEMS,
  CORE_OPERATIONS_GROUP,
  COLLAPSIBLE_NAV_GROUPS,
  HOME_NAV_ITEM,
  getGroupForSection,
} from './adminNavConfig';

const EXPECTED_LEGACY_SECTION_IDS = [
  'dashboard',
  'analytics',
  'marketing',
  'deposits',
  'high-deposits',
  'orders',
  'mandatory-video-orders',
  'api-orders',
  'order-search',
  'services',
  'telegram-tasks',
  'service-orders',
  'combo-builder',
  'promotion-packages',
  'payment-methods',
  'site-settings',
  'users',
  'user-search',
  'banned-users',
  'export-users',
  'user-transactions-search',
  'transactions',
  'support',
  'balance',
  'referrals',
  'activity-logs',
  'faq',
  'terms',
  'updates',
  'video-tutorials',
  'notifications',
  'providers',
  'smmcost',
  'smmgen',
  'jbsmmpanel',
  'worldofsmm',
  'g1618',
  'oldsmm',
  'apiowner',
  'tiksta',
  'smmraja',
  'smmtake',
  'quickmedia',
  'moolre',
  'rewards',
  'rewards-settings',
  'rate-catcher',
  'audit',
  'env-settings',
  'monitoring',
];

describe('adminNavConfig', () => {
  test('preserves all 50 legacy admin routes with zero duplicates', () => {
    const ids = ALL_NAV_ITEMS.map((item) => item.id);
    const uniqueIds = new Set(ids);

    expect(ids.length).toBe(50);
    expect(uniqueIds.size).toBe(50);

    EXPECTED_LEGACY_SECTION_IDS.forEach((sectionId) => {
      expect(uniqueIds.has(sectionId)).toBe(true);
      expect(ADMIN_SECTION_MAP[sectionId]).toBe(sectionId);
      expect(typeof ADMIN_SECTION_TITLES[sectionId]).toBe('string');
      expect(ADMIN_SECTION_TITLES[sectionId].trim().length).toBeGreaterThan(0);
    });
  });

  test('resolves all URL path aliases to valid registered sections', () => {
    const validIds = new Set(ALL_NAV_ITEMS.map((item) => item.id));
    Object.entries(ADMIN_SECTION_MAP).forEach(([alias, target]) => {
      expect(validIds.has(target)).toBe(true);
      expect(alias.length).toBeGreaterThan(0);
    });
  });

  test('getGroupForSection returns null for dashboard and the right group for every subpage', () => {
    expect(getGroupForSection(HOME_NAV_ITEM.id)).toBeNull();
    expect(getGroupForSection('orders')?.id).toBe(CORE_OPERATIONS_GROUP.id);
    expect(getGroupForSection('smmgen')?.id).toBe('smm-providers');
    expect(getGroupForSection('smmgen')?.collapsible).toBe(true);
    expect(getGroupForSection('env-settings')?.id).toBe('system-settings');
    expect(getGroupForSection('non-existent')).toBeNull();
  });

  test('group structure matches core + collapsible specification', () => {
    expect(ALL_NAV_GROUPS.length).toBe(1 + COLLAPSIBLE_NAV_GROUPS.length);
    expect(CORE_OPERATIONS_GROUP.collapsible).toBe(false);
    COLLAPSIBLE_NAV_GROUPS.forEach((group) => {
      expect(group.collapsible).toBe(true);
      expect(group.items.length).toBeGreaterThan(0);
    });
  });
});
