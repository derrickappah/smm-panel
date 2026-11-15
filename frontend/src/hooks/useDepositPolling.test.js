import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn()
    },
    channel: jest.fn(),
    removeChannel: jest.fn(),
    from: jest.fn()
  }
}), { virtual: true });

jest.mock('@/lib/currentUser', () => ({
  getCurrentUser: jest.fn()
}), { virtual: true });

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn()
  }
}));

import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/currentUser';
import { useDepositPolling } from './useDepositPolling';

function Harness(props) {
  useDepositPolling(
    props.pendingTransaction,
    props.onUpdateUser,
    props.setPendingTransaction,
    props.setOptimisticBalance,
    props.options
  );
  return null;
}

describe('useDepositPolling', () => {
  let realtimeCallback;
  let channelObj;

  beforeEach(() => {
    jest.useFakeTimers();
    realtimeCallback = null;

    channelObj = {
      on: jest.fn((_type, _filter, cb) => {
        realtimeCallback = cb;
        return channelObj;
      }),
      subscribe: jest.fn(() => channelObj)
    };

    supabase.channel.mockReturnValue(channelObj);
    supabase.removeChannel.mockImplementation(() => {});
    supabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'tok-1' } } });
    supabase.from.mockReturnValue({
      select: () => ({ eq: () => ({ single: async () => ({ data: { balance: 150 }, error: null }) }) })
    });
    getCurrentUser.mockResolvedValue({ id: 'user-1' });

    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ status: 'pending', amount: 50 })
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('subscribes to Supabase Realtime for transactions and resolves immediately on Realtime approval', async () => {
    const onUpdateUser = jest.fn();
    const setPendingTransaction = jest.fn();
    const setOptimisticBalance = jest.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <Harness
          pendingTransaction={{ id: 'tx-123', amount: 50 }}
          onUpdateUser={onUpdateUser}
          setPendingTransaction={setPendingTransaction}
          setOptimisticBalance={setOptimisticBalance}
        />
      );
    });

    expect(supabase.channel).toHaveBeenCalledWith('tx-status-tx-123');
    expect(channelObj.on).toHaveBeenCalledWith(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'transactions', filter: 'id=eq.tx-123' },
      expect.any(Function)
    );
    expect(typeof realtimeCallback).toBe('function');
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      await realtimeCallback({ new: { id: 'tx-123', status: 'approved', amount: 50 } });
    });

    expect(setOptimisticBalance).toHaveBeenCalledWith(150);
    expect(setPendingTransaction).toHaveBeenCalledWith(null);
    expect(onUpdateUser).toHaveBeenCalled();

    await act(async () => {
      root.unmount();
    });
    expect(supabase.removeChannel).toHaveBeenCalledWith(channelObj);
    container.remove();
  });
});
