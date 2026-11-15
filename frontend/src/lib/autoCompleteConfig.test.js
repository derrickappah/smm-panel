import {
  applyPostOrderVideoChange,
  getNextAutoCompleteDelayMs,
  hasExternalProviderConfigured,
  isAutoCompleteDue,
  normalizeAutoCompleteFields,
} from './autoCompleteConfig';

describe('autoCompleteConfig', () => {
  test('detects external provider configuration across built-in and custom providers', () => {
    expect(hasExternalProviderConfigured({})).toBe(false);
    expect(hasExternalProviderConfigured({ smmgen_service_id: '' })).toBe(false);
    expect(hasExternalProviderConfigured({ smmgen_service_id: '1234' })).toBe(true);
    expect(hasExternalProviderConfigured({ jbsmmpanel_service_id: 0 })).toBe(false);
    expect(hasExternalProviderConfigured({ jbsmmpanel_service_id: 42 })).toBe(true);
    expect(
      hasExternalProviderConfigured({ custom_provider_service_ids: { fastpanel: '99' } })
    ).toBe(true);
  });

  test('defaults auto-complete ON (1 min) when Post-Order Video turns ON without a provider', () => {
    const noProviderInitial = {
      post_order_video_enabled: false,
      auto_complete_enabled: false,
      auto_complete_minutes: '1',
      smmgen_service_id: '',
    };

    const next = applyPostOrderVideoChange(noProviderInitial, {
      post_order_video_enabled: true,
      post_order_video_url: 'https://example.com/v.mp4',
    });
    expect(next.post_order_video_enabled).toBe(true);
    expect(next.auto_complete_enabled).toBe(true);
    expect(next.auto_complete_minutes).toBe('1');

    // Does NOT override manual choice once Post-Order Video is already ON
    const afterManualToggle = {
      ...next,
      auto_complete_enabled: false,
      auto_complete_minutes: '5',
    };
    const afterUrlEdit = applyPostOrderVideoChange(afterManualToggle, {
      post_order_video_enabled: true,
      post_order_video_url: 'https://example.com/v2.mp4',
    });
    expect(afterUrlEdit.auto_complete_enabled).toBe(false);
    expect(afterUrlEdit.auto_complete_minutes).toBe('5');

    // Does NOT force auto-complete ON when an external provider IS configured
    const withProvider = applyPostOrderVideoChange(
      { ...noProviderInitial, smmgen_service_id: '777' },
      { post_order_video_enabled: true, post_order_video_url: '' }
    );
    expect(withProvider.auto_complete_enabled).toBe(false);
  });

  test('normalizes and validates configurable auto-complete minutes', () => {
    expect(normalizeAutoCompleteFields({ auto_complete_enabled: false, auto_complete_minutes: '' })).toEqual({
      auto_complete_enabled: false,
      auto_complete_minutes: 1,
    });
    expect(normalizeAutoCompleteFields({ auto_complete_enabled: true, auto_complete_minutes: '0.5' })).toEqual({
      auto_complete_enabled: true,
      auto_complete_minutes: 0.5,
    });
    expect(() =>
      normalizeAutoCompleteFields({ auto_complete_enabled: true, auto_complete_minutes: '0' })
    ).toThrow(/greater than 0/i);
  });

  test('detects due orders and schedules next auto-complete timeout accurately', () => {
    const now = Date.parse('2026-11-15T12:01:00.000Z');
    expect(
      isAutoCompleteDue(
        { status: 'processing', auto_complete_at: '2026-11-15T12:01:00.000Z' },
        now
      )
    ).toBe(true);
    expect(
      isAutoCompleteDue(
        { status: 'completed', auto_complete_at: '2026-11-15T12:00:00.000Z' },
        now
      )
    ).toBe(false);

    const delay = getNextAutoCompleteDelayMs(
      [
        { status: 'completed', auto_complete_at: '2026-11-15T12:00:30.000Z' },
        { status: 'processing', auto_complete_at: '2026-11-15T12:01:30.000Z' },
      ],
      now
    );
    expect(delay).toBe(30300);

    expect(
      getNextAutoCompleteDelayMs(
        [{ status: 'pending', auto_complete_at: '2026-11-15T12:00:45.000Z' }],
        now
      )
    ).toBe(250);
  });
});
