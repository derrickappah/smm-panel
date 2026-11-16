import { uploadVideoFile } from './videoUpload';

describe('uploadVideoFile', () => {
  const createSampleFile = () => ({
    name: 'demo.mp4',
    type: 'video/mp4',
    size: 1024 * 1024,
  });

  test('refreshes session and retries upload when Storage returns "exp" claim timestamp check failed', async () => {
    let uploadAttempts = 0;
    let refreshCalls = 0;

    const mockClient = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'stale-jwt' } } }),
        refreshSession: async () => {
          refreshCalls += 1;
          return { data: { session: { access_token: 'fresh-jwt' } }, error: null };
        },
      },
      storage: {
        from: () => ({
          upload: async () => {
            uploadAttempts += 1;
            if (uploadAttempts === 1) {
              return { error: { statusCode: '403', message: '"exp" claim timestamp check failed' } };
            }
            return { error: null };
          },
          getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.example.com/${path}` } }),
        }),
      },
    };

    const url = await uploadVideoFile(createSampleFile(), { client: mockClient });
    expect(refreshCalls).toBe(1);
    expect(uploadAttempts).toBe(2);
    expect(url).toMatch(/^https:\/\/cdn\.example\.com\/post-order-videos\//);
  });

  test('throws a clear session-expired error when refreshSession fails after JWT exp error', async () => {
    const mockClient = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'stale-jwt' } } }),
        refreshSession: async () => ({ data: { session: null }, error: { message: 'Invalid Refresh Token' } }),
      },
      storage: {
        from: () => ({
          upload: async () => ({
            error: { statusCode: '403', message: '"exp" claim timestamp check failed' },
          }),
        }),
      },
    };

    await expect(uploadVideoFile(createSampleFile(), { client: mockClient })).rejects.toThrow(
      /login session has expired.*log out and sign back in/i
    );
  });
});
