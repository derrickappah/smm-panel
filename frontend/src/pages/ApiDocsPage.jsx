import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '@/components/Navbar';
import SEO from '@/components/SEO';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Copy, Check, RefreshCw, Eye, EyeOff } from 'lucide-react';

const ADD_ORDER_TYPES = [
  {
    type: 'Default',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page (URL-encode if link contains &)' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'comments (optional)', description: 'Comments list separated by \\r\\n or \\n (required for Custom Comments services)' },
      { name: 'runs (optional)', description: 'Runs to deliver' },
      { name: 'interval (optional)', description: 'Interval in minutes' }
    ]
  },
  {
    type: 'Package',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' }
    ]
  },
  {
    type: 'Custom Comments',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'comments', description: 'Comments list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Mentions',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'usernames', description: 'Usernames list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Mentions with Hashtags',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'usernames', description: 'Usernames list separated by \\r\\n or \\n' },
      { name: 'hashtags', description: 'Hashtags list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Mentions Custom List',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'usernames', description: 'Usernames list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Mentions Hashtag',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'hashtag', description: 'Hashtag to scrape usernames from' }
    ]
  },
  {
    type: 'Mentions User Followers',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'username', description: 'URL to scrape followers from' }
    ]
  },
  {
    type: 'Mentions Media Likers',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'media', description: 'Media URL to scrape likers from' }
    ]
  },
  {
    type: 'Custom Comments Package',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'comments', description: 'Comments list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Comment Likes',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'username', description: 'Username of the comment owner' }
    ]
  },
  {
    type: 'Poll',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'answer_number', description: 'Answer number of the poll' }
    ]
  },
  {
    type: 'Invites from Groups',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'groups', description: 'Groups list separated by \\r\\n or \\n' }
    ]
  },
  {
    type: 'Subscriptions',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'username', description: 'Username' },
      { name: 'min', description: 'Quantity min' },
      { name: 'max', description: 'Quantity max' },
      {
        name: 'posts (optional)',
        description:
          'Use this parameter if you want to limit the number of new (future) posts that will be parsed and for which orders will be created. If posts parameter is not set, the subscription will be created for an unlimited number of posts.'
      },
      {
        name: 'old_posts (optional)',
        description:
          'Number of existing posts that will be parsed and for which orders will be created, can be used if this option is available for the service.'
      },
      {
        name: 'delay',
        description:
          'Delay in minutes. Possible values: 0, 5, 10, 15, 20, 30, 40, 50, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 420, 480, 540, 600'
      },
      { name: 'expiry (optional)', description: 'Expiry date. Format d/m/Y' }
    ]
  },
  {
    type: 'Web Traffic',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'add' },
      { name: 'service', description: 'Service ID' },
      { name: 'link', description: 'Link to page' },
      { name: 'quantity', description: 'Needed quantity' },
      { name: 'runs (optional)', description: 'Runs to deliver' },
      { name: 'interval (optional)', description: 'Interval in minutes' },
      { name: 'country', description: 'Country code or full country name. Format: "US" or "United States"' },
      {
        name: 'device',
        description:
          'Device name. 1 - Desktop, 2 - Mobile (Android), 3 - Mobile (IOS), 4 - Mixed (Mobile), 5 - Mixed (Mobile & Desktop)'
      },
      {
        name: 'type_of_traffic',
        description: '1 - Google Keyword, 2 - Custom Referrer, 3 - Blank Referrer'
      },
      { name: 'google_keyword', description: 'required if type_of_traffic = 1' },
      { name: 'referring_url', description: 'required if type_of_traffic = 2' }
    ]
  }
];

const DOC_SECTIONS = [
  {
    id: 'services',
    title: 'Service list',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'services' }
    ],
    example: `[
    {
        "service": 1,
        "name": "Followers",
        "type": "Default",
        "category": "First Category",
        "rate": "0.90",
        "min": "50",
        "max": "10000",
        "refill": true,
        "cancel": true
    },
    {
        "service": 2,
        "name": "Comments",
        "type": "Custom Comments",
        "category": "Second Category",
        "rate": "8",
        "min": "10",
        "max": "1500",
        "refill": false,
        "cancel": true
    }
]`
  },
  {
    id: 'add',
    title: 'Add order',
    isAddOrder: true,
    example: `{
    "order": 23501
}`
  },
  {
    id: 'status',
    title: 'Order status',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'status' },
      { name: 'order', description: 'Order ID' }
    ],
    example: `{
    "charge": "0.27819",
    "start_count": "3572",
    "status": "Partial",
    "remains": "157",
    "currency": "GHS"
}`
  },
  {
    id: 'multiple_status',
    title: 'Multiple orders status',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'status' },
      { name: 'orders', description: 'Order IDs (separated by a comma, up to 100 IDs)' }
    ],
    example: `{
    "1": {
        "charge": "0.27819",
        "start_count": "3572",
        "status": "Partial",
        "remains": "157",
        "currency": "GHS"
    },
    "10": {
        "error": "Incorrect order ID"
    },
    "100": {
        "charge": "1.44219",
        "start_count": "234",
        "status": "In progress",
        "remains": "10",
        "currency": "GHS"
    }
}`
  },
  {
    id: 'refill',
    title: 'Create refill',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'refill' },
      { name: 'order', description: 'Order ID' }
    ],
    example: `{
    "refill": "1"
}`
  },
  {
    id: 'multiple_refill',
    title: 'Create multiple refill',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'refill' },
      { name: 'orders', description: 'Order IDs (separated by a comma, up to 100 IDs)' }
    ],
    example: `[
    {
        "order": 1,
        "refill": 1
    },
    {
        "order": 2,
        "refill": 2
    },
    {
        "order": 3,
        "refill": {
            "error": "Incorrect order ID"
        }
    }
]`
  },
  {
    id: 'refill_status',
    title: 'Get refill status',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'refill_status' },
      { name: 'refill', description: 'Refill ID' }
    ],
    example: `{
    "status": "Completed"
}`
  },
  {
    id: 'multiple_refill_status',
    title: 'Get multiple refill status',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'refill_status' },
      { name: 'refills', description: 'Refill IDs (separated by a comma, up to 100 IDs)' }
    ],
    example: `[
    {
        "refill": 1,
        "status": "Completed"
    },
    {
        "refill": 2,
        "status": "Rejected"
    },
    {
        "refill": 3,
        "status": {
            "error": "Refill not found"
        }
    }
]`
  },
  {
    id: 'cancel',
    title: 'Create cancel',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'cancel' },
      { name: 'orders', description: 'Order IDs (separated by a comma, up to 100 IDs)' }
    ],
    example: `[
    {
        "order": 9,
        "cancel": {
            "error": "Incorrect order ID"
        }
    },
    {
        "order": 2,
        "cancel": 1
    }
]`
  },
  {
    id: 'balance',
    title: 'User balance',
    params: [
      { name: 'key', description: 'Your API key' },
      { name: 'action', description: 'balance' }
    ],
    example: `{
    "balance": "100.84292",
    "currency": "GHS"
}`
  }
];

const ApiDocsPage = ({ user, onLogout }) => {
  const navigate = useNavigate();
  const [selectedAddType, setSelectedAddType] = useState('Default');
  const [apiKey, setApiKey] = useState('');
  const [loadingKey, setLoadingKey] = useState(false);
  const [regeneratingKey, setRegeneratingKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const apiUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/v2`
      : 'https://boostupgh.com/api/v2';

  const fetchUserApiKey = useCallback(async () => {
    if (!user?.id) return;
    setLoadingKey(true);
    try {
      const {
        data: { session }
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) return;

      const res = await fetch('/api/user/api-key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const data = await res.json();
      if (res.ok && data.api_key) {
        setApiKey(data.api_key);
      }
    } catch (err) {
      console.error('Failed to fetch API key:', err);
    } finally {
      setLoadingKey(false);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchUserApiKey();
  }, [fetchUserApiKey]);

  const handleRegenerateKey = async () => {
    if (!user?.id) return;
    setRegeneratingKey(true);
    try {
      const {
        data: { session }
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) {
        toast.error('Please sign in again');
        return;
      }

      const res = await fetch('/api/user/api-key', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      const data = await res.json();
      if (res.ok && data.api_key) {
        setApiKey(data.api_key);
        setShowKey(true);
        toast.success('New API key generated');
      } else {
        toast.error(data.error || 'Failed to generate API key');
      }
    } catch {
      toast.error('Network error');
    } finally {
      setRegeneratingKey(false);
    }
  };

  const handleCopyKey = () => {
    if (!apiKey) return;
    navigator.clipboard.writeText(apiKey);
    setCopiedKey(true);
    toast.success('API key copied');
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const activeAddOrderConfig =
    ADD_ORDER_TYPES.find((item) => item.type === selectedAddType) || ADD_ORDER_TYPES[0];

  const maskedKey = apiKey ? `${apiKey.slice(0, 6)}${'•'.repeat(26)}${apiKey.slice(-4)}` : '';

  return (
    <div className="min-h-screen bg-gray-50">
      <SEO
        title="API - BoostUp GH"
        description="BoostUp GH API v2 documentation."
        canonical="/api-docs"
      />
      <Navbar user={user} onLogout={onLogout} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-20 md:pt-8 pb-12">
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-5 sm:p-8 space-y-8">
          {/* Top Summary Table */}
          <div>
            <h1 className="text-xl font-bold text-gray-900 mb-4">Api Documentations</h1>
            <div className="border border-gray-200 rounded-md overflow-hidden">
              <table className="w-full text-sm text-left divide-y divide-gray-200">
                <tbody className="divide-y divide-gray-200">
                  <tr>
                    <td className="px-4 py-3 font-medium text-gray-800 bg-gray-100 w-40 sm:w-52">
                      HTTP Method
                    </td>
                    <td className="px-4 py-3 text-gray-900">POST</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium text-gray-800 bg-gray-100">
                      API URL
                    </td>
                    <td className="px-4 py-3 text-gray-900 font-mono break-all">
                      {apiUrl}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium text-gray-800 bg-gray-100">
                      API Key
                    </td>
                    <td className="px-4 py-3 text-gray-900">
                      {user ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="px-2.5 py-1 bg-gray-100 border border-gray-200 rounded text-xs sm:text-sm font-mono break-all">
                            {loadingKey ? '...' : showKey ? apiKey : maskedKey}
                          </code>
                          <button
                            type="button"
                            onClick={() => setShowKey((prev) => !prev)}
                            disabled={!apiKey || loadingKey}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                          >
                            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            {showKey ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            onClick={handleCopyKey}
                            disabled={!apiKey || loadingKey}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                          >
                            {copiedKey ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedKey ? 'Copied' : 'Copy'}
                          </button>
                          <button
                            type="button"
                            onClick={handleRegenerateKey}
                            disabled={regeneratingKey || loadingKey}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-600 bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${regeneratingKey ? 'animate-spin' : ''}`} />
                            Generate new
                          </button>
                        </div>
                      ) : (
                        <span>
                          Get an API key after{' '}
                          <button
                            type="button"
                            onClick={() => navigate('/auth')}
                            className="text-indigo-600 hover:underline font-medium"
                          >
                            signing in
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 font-medium text-gray-800 bg-gray-100">
                      Response format
                    </td>
                    <td className="px-4 py-3 text-gray-900">JSON</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Endpoint Sections */}
          {DOC_SECTIONS.map((section) => {
            const paramsList = section.isAddOrder ? activeAddOrderConfig.params : section.params;

            return (
              <div key={section.id} className="space-y-3 pt-2 border-t border-gray-100 first:border-t-0">
                <h2 className="text-base font-bold text-gray-900">{section.title}</h2>

                {section.isAddOrder && (
                  <div className="max-w-xs">
                    <select
                      aria-label="Order Type"
                      data-testid="add-order-type-select"
                      value={selectedAddType}
                      onChange={(e) => setSelectedAddType(e.target.value)}
                      className="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
                    >
                      {ADD_ORDER_TYPES.map((item) => (
                        <option key={item.type} value={item.type}>
                          {item.type}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="border border-gray-200 rounded-md overflow-hidden">
                  <table className="w-full text-sm text-left divide-y divide-gray-200">
                    <thead className="bg-gray-200/80">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold text-gray-800 w-44 sm:w-56">
                          Parameters
                        </th>
                        <th className="px-4 py-2.5 font-semibold text-gray-800">
                          Description
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 bg-white">
                      {paramsList.map((param) => (
                        <tr key={param.name}>
                          <td className="px-4 py-2.5 text-gray-900 font-medium whitespace-nowrap">
                            {param.name}
                          </td>
                          <td className="px-4 py-2.5 text-gray-600">
                            {param.description}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <p className="text-sm font-semibold text-gray-700 mb-1.5">Example response</p>
                  <pre className="bg-gray-900 text-gray-100 rounded-md p-3.5 text-xs sm:text-sm font-mono overflow-x-auto leading-relaxed">
                    <code>{section.example}</code>
                  </pre>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ApiDocsPage;
