import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { 
  Send, 
  Users, 
  MessageSquare, 
  CheckCircle, 
  Clock, 
  ExternalLink, 
  RefreshCw,
  Search,
  Award,
  Calendar,
  ToggleLeft,
  ToggleRight
} from 'lucide-react';

export default function AdminTelegramCommentTasks() {
  const [activeTab, setActiveTab] = useState('orders'); // 'orders' | 'workers'
  const [orders, setOrders] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch telegram workers
      const { data: workersData, error: workersErr } = await supabase
        .from('telegram_workers')
        .select('*')
        .order('total_comments_completed', { ascending: false });

      if (workersErr) console.warn('Workers fetch error:', workersErr);
      else setWorkers(workersData || []);

      // 2. Fetch orders routed to Telegram (services/packages marked send_to_telegram or having worker tasks)
      const { data: ordersData, error: ordersErr } = await supabase
        .rpc('get_admin_telegram_tasks_orders', { p_limit: 100 });

      if (ordersErr) {
        console.warn('Orders fetch error via RPC, falling back:', ordersErr);
        const { data: fallbackData } = await supabase
          .from('orders')
          .select('id, user_id, service_name, link, quantity, status, comments, created_at, completed_at')
          .order('created_at', { ascending: false })
          .limit(50);
        setOrders(fallbackData || []);
      } else {
        setOrders(ordersData || []);
      }

      // 3. Fetch completed tasks breakdown
      const { data: tasksData, error: tasksErr } = await supabase
        .from('worker_order_tasks')
        .select('id, order_id, telegram_user_id, comments_done, submitted_at, worker:worker_id(first_name, telegram_username)')
        .order('submitted_at', { ascending: false })
        .limit(100);

      if (tasksErr) console.warn('Tasks fetch error:', tasksErr);
      else setTasks(tasksData || []);

    } catch (err) {
      console.error('Error loading Telegram comments data:', err);
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const handleToggleWorker = async (workerId, currentStatus) => {
    try {
      const { error } = await supabase
        .from('telegram_workers')
        .update({ is_active: !currentStatus })
        .eq('id', workerId);

      if (error) throw error;
      setWorkers(prev => prev.map(w => w.id === workerId ? { ...w, is_active: !currentStatus } : w));
      toast.success(!currentStatus ? 'Worker activated' : 'Worker deactivated');
    } catch (err) {
      toast.error('Failed to update worker status: ' + err.message);
    }
  };

  // Group tasks by order_id
  const tasksByOrder = useMemo(() => {
    const map = {};
    for (const t of tasks) {
      if (!map[t.order_id]) map[t.order_id] = [];
      map[t.order_id].push(t);
    }
    return map;
  }, [tasks]);

  // Filtered lists
  const filteredOrders = useMemo(() => {
    if (!searchTerm.trim()) return orders;
    const s = searchTerm.toLowerCase();
    return orders.filter(o => 
      o.id.toLowerCase().includes(s) ||
      (o.service_name && o.service_name.toLowerCase().includes(s)) ||
      (o.link && o.link.toLowerCase().includes(s))
    );
  }, [orders, searchTerm]);

  const filteredWorkers = useMemo(() => {
    if (!searchTerm.trim()) return workers;
    const s = searchTerm.toLowerCase();
    return workers.filter(w => 
      (w.first_name && w.first_name.toLowerCase().includes(s)) ||
      (w.telegram_username && w.telegram_username.toLowerCase().includes(s)) ||
      String(w.telegram_user_id).includes(s)
    );
  }, [workers, searchTerm]);

  // Summary stats
  const totalCommentsFulfilled = useMemo(() => {
    return workers.reduce((sum, w) => sum + (w.total_comments_completed || 0), 0);
  }, [workers]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2 text-gray-900">
            <Send className="w-6 h-6 text-sky-600" />
            Telegram Manual Comment Tasks
          </h2>
          <p className="text-sm text-gray-500">
            Monitor real-time manual comment fulfillment, worker leaderboard, and order progress.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={handleRefresh}
            variant="outline"
            size="sm"
            disabled={refreshing}
            className="flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="bg-sky-50 border-sky-200">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 bg-sky-100 text-sky-700 rounded-xl">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm text-sky-700 font-medium">Registered Workers</p>
              <p className="text-2xl font-bold text-sky-950">{workers.length}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-emerald-50 border-emerald-200">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 bg-emerald-100 text-emerald-700 rounded-xl">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm text-emerald-700 font-medium">Comments Fulfilled</p>
              <p className="text-2xl font-bold text-emerald-950">{totalCommentsFulfilled.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-purple-50 border-purple-200">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="p-3 bg-purple-100 text-purple-700 rounded-xl">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm text-purple-700 font-medium">Active Workers</p>
              <p className="text-2xl font-bold text-purple-950">
                {workers.filter(w => w.is_active).length}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
        <div className="flex gap-2">
          <Button
            variant={activeTab === 'orders' ? 'default' : 'outline'}
            onClick={() => setActiveTab('orders')}
            className={activeTab === 'orders' ? 'bg-sky-600 hover:bg-sky-700' : ''}
          >
            Comment Orders ({filteredOrders.length})
          </Button>
          <Button
            variant={activeTab === 'workers' ? 'default' : 'outline'}
            onClick={() => setActiveTab('workers')}
            className={activeTab === 'workers' ? 'bg-sky-600 hover:bg-sky-700' : ''}
          >
            Worker Leaderboard ({filteredWorkers.length})
          </Button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <Input
            placeholder={activeTab === 'orders' ? 'Search orders...' : 'Search workers...'}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* Tab: Orders View */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          {filteredOrders.length === 0 ? (
            <div className="text-center py-12 bg-white rounded-xl border border-gray-200 text-gray-500">
              No comment orders found matching your search.
            </div>
          ) : (
            filteredOrders.map(order => {
              const orderTasks = tasksByOrder[order.id] || [];
              const commentsDone = orderTasks.reduce((acc, t) => acc + (t.comments_done || 0), 0);
              const progressPct = Math.min(100, Math.round((commentsDone / (order.quantity || 1)) * 100));

              return (
                <Card key={order.id} className="overflow-hidden border border-gray-200 hover:shadow-sm transition-all">
                  <div className="p-4 sm:p-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-sm bg-gray-100 px-2.5 py-1 rounded-md text-gray-800">
                          #{order.id.substring(0, 8)}
                        </span>
                        <Badge variant={order.status === 'completed' ? 'success' : order.status === 'processing' ? 'default' : 'outline'} className={order.status === 'completed' ? 'bg-green-100 text-green-700 border-green-300' : 'bg-sky-100 text-sky-700 border-sky-300'}>
                          {order.status.toUpperCase()}
                        </Badge>
                        <span className="text-xs text-gray-500 flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {new Date(order.created_at).toLocaleString()}
                        </span>
                      </div>
                      <a
                        href={order.link}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-sky-600 hover:underline flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Target Post Link
                      </a>
                    </div>

                    <h4 className="font-semibold text-gray-900 mb-1">{order.service_name || 'Comment Service'}</h4>

                    {/* Progress Bar */}
                    <div className="mt-3 space-y-1.5">
                      <div className="flex justify-between text-xs text-gray-600">
                        <span>Progress: <b>{commentsDone}</b> of <b>{order.quantity}</b> comments</span>
                        <span className="font-semibold text-sky-600">{progressPct}%</span>
                      </div>
                      <div className="w-full h-2.5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${order.status === 'completed' ? 'bg-green-500' : 'bg-sky-500'}`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Custom comment instructions if present */}
                    {order.comments && (
                      <div className="mt-3 p-2.5 bg-gray-50 rounded-lg border border-gray-100 text-xs text-gray-700">
                        <span className="font-semibold block text-gray-800 mb-0.5">Instructions / Comments:</span>
                        <p className="whitespace-pre-wrap">{order.comments}</p>
                      </div>
                    )}

                    {/* Workers who contributed to this order */}
                    {orderTasks.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-gray-100">
                        <p className="text-xs font-semibold text-gray-700 mb-2">Worker Contributions:</p>
                        <div className="flex flex-wrap gap-2">
                          {orderTasks.map(t => (
                            <span key={t.id} className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-gray-200 rounded-lg text-xs text-gray-700 shadow-2xs">
                              👤 <b>{t.worker?.first_name || 'Worker'}</b>
                              {t.worker?.telegram_username ? ` (@${t.worker.telegram_username})` : ''}: 
                              <span className="text-emerald-600 font-bold">+{t.comments_done}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* Tab: Workers Leaderboard */}
      {activeTab === 'workers' && (
        <Card className="border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-gray-600 border-b border-gray-200">
                <tr>
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Worker</th>
                  <th className="py-3 px-4">Telegram ID</th>
                  <th className="py-3 px-4 text-center">Comments Posted</th>
                  <th className="py-3 px-4 text-center">Tasks Logged</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredWorkers.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="text-center py-8 text-gray-500">
                      No registered workers yet. Users can start the bot via Telegram to register!
                    </td>
                  </tr>
                ) : (
                  filteredWorkers.map((w, index) => (
                    <tr key={w.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="py-3 px-4 font-semibold">
                        {index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `#${index + 1}`}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-gray-900">{w.first_name || 'Worker'} {w.last_name || ''}</div>
                        {w.telegram_username && (
                          <div className="text-xs text-sky-600">@{w.telegram_username}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-gray-500">
                        {w.telegram_user_id}
                      </td>
                      <td className="py-3 px-4 text-center font-bold text-emerald-600">
                        {w.total_comments_completed}
                      </td>
                      <td className="py-3 px-4 text-center text-gray-700">
                        {w.total_orders_completed}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${w.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                          {w.is_active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggleWorker(w.id, w.is_active)}
                          className={w.is_active ? 'text-red-600 hover:text-red-700' : 'text-green-600 hover:text-green-700'}
                          title={w.is_active ? 'Disable worker' : 'Enable worker'}
                        >
                          {w.is_active ? <ToggleRight className="w-5 h-5" /> : <ToggleLeft className="w-5 h-5" />}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
