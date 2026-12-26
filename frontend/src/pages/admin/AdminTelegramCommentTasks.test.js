import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import AdminTelegramCommentTasks from './AdminTelegramCommentTasks';

const mockUpdateSingle = jest.fn();
const mockUpdateSelect = jest.fn();
const mockUpdateEq = jest.fn();
const mockOrdersUpdate = jest.fn();
const mockOrderFetchSingle = jest.fn();
const mockOrderFetchEq = jest.fn();
const mockOrdersSelect = jest.fn();
const mockRpc = jest.fn();
const mockFrom = jest.fn();
const mockSaveOrderStatusHistory = jest.fn();
const mockProcessManualRefund = jest.fn();

const sampleOrders = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    user_id: 'user-1',
    user_name: 'Alice',
    user_email: 'alice@example.com',
    service_name: 'TikTok Comments',
    link: 'https://tiktok.com/@alice/video/1',
    quantity: 10,
    status: 'processing',
    comments_done: 3,
    created_at: '2026-12-26T10:00:00.000Z',
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    user_id: 'user-2',
    user_name: 'Bob',
    user_email: 'bob@example.com',
    service_name: 'TikTok Comments',
    link: 'https://tiktok.com/@bob/video/2',
    quantity: 15,
    status: 'completed',
    comments_done: 15,
    created_at: '2026-12-26T09:00:00.000Z',
  },
  {
    id: '33333333-3333-3333-3333-333333333333',
    user_id: 'user-3',
    user_name: 'Carol',
    user_email: 'carol@example.com',
    service_name: 'TikTok Comments',
    link: 'https://tiktok.com/@carol/video/3',
    quantity: 20,
    status: 'partial',
    comments_done: 12,
    created_at: '2026-12-26T08:00:00.000Z',
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    user_id: 'user-4',
    user_name: 'Dave',
    user_email: 'dave@example.com',
    service_name: 'TikTok Comments',
    link: 'https://tiktok.com/@dave/video/4',
    quantity: 10,
    status: 'refunded',
    comments_done: 0,
    created_at: '2026-12-26T07:00:00.000Z',
  },
  {
    id: '55555555-5555-5555-5555-555555555555',
    user_id: 'user-5',
    user_name: 'Eve',
    user_email: 'eve@example.com',
    service_name: 'TikTok Comments',
    link: 'https://tiktok.com/@eve/video/5',
    quantity: 10,
    status: 'cancelled',
    comments_done: 0,
    created_at: '2026-12-26T06:00:00.000Z',
  },
];

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args) => mockFrom(...args),
    rpc: (...args) => mockRpc(...args),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('@/lib/orderStatusHistory', () => ({
  saveOrderStatusHistory: (...args) => mockSaveOrderStatusHistory(...args),
}));

jest.mock('@/lib/refunds', () => ({
  processManualRefund: (...args) => mockProcessManualRefund(...args),
}));

beforeAll(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  jest.clearAllMocks();

  mockUpdateSelect.mockReturnValue({ single: mockUpdateSingle });
  mockUpdateEq.mockReturnValue({ select: mockUpdateSelect });
  mockOrdersUpdate.mockReturnValue({ eq: mockUpdateEq });
  mockOrderFetchEq.mockReturnValue({ single: mockOrderFetchSingle });
  mockOrdersSelect.mockReturnValue({ eq: mockOrderFetchEq });
  mockSaveOrderStatusHistory.mockResolvedValue({ success: true });
  mockProcessManualRefund.mockResolvedValue({ success: true, message: 'Refund processed' });
  mockRpc.mockResolvedValue({ data: sampleOrders, error: null });
  mockFrom.mockImplementation((table) => {
    if (table === 'telegram_workers') {
      return {
        select: () => ({
          order: () => Promise.resolve({ data: [], error: null }),
        }),
      };
    }
    if (table === 'worker_order_tasks') {
      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    }
    if (table === 'orders') {
      return {
        update: mockOrdersUpdate,
        select: mockOrdersSelect,
      };
    }
    return {};
  });
});

async function mountComponent() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<AdminTelegramCommentTasks />);
  });

  // Flush async fetchData promises
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  return {
    container,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('AdminTelegramCommentTasks mobile status dropdown', () => {
  test('renders labeled status select with normalized value for every mobile card', async () => {
    const { container, cleanup } = await mountComponent();
    try {
      const selects = container.querySelectorAll('select[aria-label="Change order status"]');
      expect(selects).toHaveLength(sampleOrders.length);

      expect(container.querySelector(`#mobile-order-status-${sampleOrders[0].id}`).value).toBe('processing');
      expect(container.querySelector(`#mobile-order-status-${sampleOrders[1].id}`).value).toBe('completed');
      expect(container.querySelector(`#mobile-order-status-${sampleOrders[2].id}`).value).toBe('partial');
      expect(container.querySelector(`#mobile-order-status-${sampleOrders[3].id}`).value).toBe('refunded');
      expect(container.querySelector(`#mobile-order-status-${sampleOrders[4].id}`).value).toBe('canceled');

      const label = container.querySelector(`label[for="mobile-order-status-${sampleOrders[0].id}"]`);
      expect(label).not.toBeNull();
      expect(label.textContent).toBe('Change Status');
    } finally {
      cleanup();
    }
  });

  test('changing mobile select updates order status in Supabase, UI, and history', async () => {
    mockUpdateSingle.mockResolvedValue({
      data: {
        id: sampleOrders[0].id,
        status: 'completed',
        completed_at: '2026-12-26T16:00:00.000Z',
      },
      error: null,
    });

    const { container, cleanup } = await mountComponent();
    try {
      const select = container.querySelector(`#mobile-order-status-${sampleOrders[0].id}`);
      const card = select.closest('.bg-white.p-4');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(select, 'completed');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });

      expect(mockOrdersUpdate).toHaveBeenCalledTimes(1);
      const updatePayload = mockOrdersUpdate.mock.calls[0][0];
      expect(updatePayload.status).toBe('completed');
      expect(updatePayload.completed_at).toBeDefined();
      expect(updatePayload.updated_at).toBeDefined();
      expect(mockUpdateEq).toHaveBeenCalledWith('id', sampleOrders[0].id);
      expect(mockSaveOrderStatusHistory).toHaveBeenCalledWith(
        sampleOrders[0].id,
        'completed',
        'manual',
        null,
        'processing'
      );

      expect(select.value).toBe('completed');
      expect(card.textContent).toContain('completed');
    } finally {
      cleanup();
    }
  });

  test('clicking Mark Completed on mobile card updates status to completed', async () => {
    mockUpdateSingle.mockResolvedValue({
      data: {
        id: sampleOrders[2].id,
        status: 'completed',
        completed_at: '2026-12-26T16:05:00.000Z',
      },
      error: null,
    });

    const { container, cleanup } = await mountComponent();
    try {
      const select = container.querySelector(`#mobile-order-status-${sampleOrders[2].id}`);
      const card = select.closest('.bg-white.p-4');
      const markBtn = Array.from(card.querySelectorAll('button')).find((b) =>
        b.textContent.includes('Mark Completed')
      );
      expect(markBtn).toBeDefined();

      await act(async () => {
        markBtn.click();
      });

      expect(mockOrdersUpdate).toHaveBeenCalledTimes(1);
      expect(mockOrdersUpdate.mock.calls[0][0].status).toBe('completed');
      expect(mockUpdateEq).toHaveBeenCalledWith('id', sampleOrders[2].id);
      expect(select.value).toBe('completed');
    } finally {
      cleanup();
    }
  });

  test('clicking Refund on a canceled mobile card processes manual refund and sets status to refunded', async () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockOrderFetchSingle.mockResolvedValue({
      data: {
        id: sampleOrders[4].id,
        user_id: sampleOrders[4].user_id,
        status: 'cancelled',
        refund_status: null,
        total_cost: 12.5,
      },
      error: null,
    });

    const { container, cleanup } = await mountComponent();
    try {
      const select = container.querySelector(`#mobile-order-status-${sampleOrders[4].id}`);
      const card = select.closest('.bg-white.p-4');
      const refundBtn = Array.from(card.querySelectorAll('button')).find((b) =>
        b.textContent.trim() === 'Refund'
      );
      expect(refundBtn).toBeDefined();

      await act(async () => {
        refundBtn.click();
      });

      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(mockProcessManualRefund).toHaveBeenCalledWith({
        id: sampleOrders[4].id,
        user_id: sampleOrders[4].user_id,
        status: 'cancelled',
        refund_status: null,
        total_cost: 12.5,
      });
      expect(select.value).toBe('refunded');
    } finally {
      confirmSpy.mockRestore();
      cleanup();
    }
  });
});
