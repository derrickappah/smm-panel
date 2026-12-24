import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { 
    Users, DollarSign, ShoppingCart, Activity, RefreshCw, Download, 
    Search, ArrowUpDown, ArrowUp, ArrowDown, ExternalLink, Globe, Monitor, Compass, TrendingUp,
    ChevronDown
} from 'lucide-react';
import { toast } from 'sonner';
import { 
    ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid, AreaChart, Area
} from 'recharts';
import { 
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";
import { 
    Select, SelectContent, SelectItem, SelectTrigger, SelectValue 
} from '@/components/ui/select';

// Segment constants
const SEGMENTS = {
    all: { label: 'All Users', desc: 'Every registered user profile', color: '#6366f1' },
    deposited_and_used: { label: 'Active Depositors', desc: 'Deposited and placed orders', color: '#10b981' },
    deposited_unused: { label: 'Idle Depositors', desc: 'Deposited but left balance unused', color: '#f59e0b' },
    never_deposited_or_ordered: { label: 'Dead Signups', desc: 'Registered but never deposited or ordered', color: '#ef4444' },
    browsers: { label: 'Browsers', desc: 'Active in last 30 days but never deposited', color: '#06b6d4' },
    frequent_buyers: { label: 'Frequent Buyers', desc: 'Customers with 10+ orders', color: '#8b5cf6' }
};

// Gradient reference mapping
const GRADIENTS = [
    'url(#emeraldGrad)',
    'url(#amberGrad)',
    'url(#roseGrad)',
    'url(#cyanGrad)',
    'url(#purpleGrad)'
];

const COLORS = ['#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#8b5cf6'];

// Country flag generator from ISO code (e.g. GH -> 🇬🇭)
const getFlagEmoji = (countryCode) => {
    if (!countryCode || countryCode === 'UN') return '🌐';
    const codePoints = countryCode
        .toUpperCase()
        .split('')
        .map(char => 127397 + char.charCodeAt(0));
    try {
        return String.fromCodePoint(...codePoints);
    } catch (e) {
        return '🌐';
    }
};

// Premium Custom Tooltip Component (supporting single or multi-series payload)
const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
        const date = payload[0].payload.date || payload[0].payload.name;
        return (
            <div className="bg-white/95 backdrop-blur-md border border-gray-200 p-3 rounded-lg shadow-xl text-xs space-y-2 min-w-[170px]">
                <p className="font-bold text-gray-900 border-b border-gray-100 pb-1">{date}</p>
                <div className="space-y-1.5">
                    {payload.map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-4 font-semibold">
                            <div className="flex items-center gap-1.5" style={{ color: item.color || item.fill }}>
                                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color || item.fill }} />
                                <span>{item.name}</span>
                            </div>
                            <span className="font-extrabold text-gray-900">{item.value.toLocaleString()}</span>
                        </div>
                    ))}
                </div>
            </div>
        );
    }
    return null;
};

export default function AdminAnalytics() {
    const [activeTab, setActiveTab] = useState('segmentation'); // 'segmentation' | 'live'
    
    // Live Tracker State
    const [onlineUsers, setOnlineUsers] = useState([]);
    
    // Segmentation Stats State
    const [segmentStats, setSegmentStats] = useState({
        total_users: 0,
        deposited_and_used: 0,
        deposited_unused: 0,
        never_deposited_or_ordered: 0,
        browsers: 0,
        frequent_buyers: 0
    });
    const [signupTrend, setSignupTrend] = useState([]);
    const [statsLoading, setStatsLoading] = useState(true);
    const [chartType, setChartType] = useState('donut'); // 'donut' | 'bar'

    // List State
    const [activeSegment, setActiveSegment] = useState('all');
    const [usersList, setUsersList] = useState([]);
    const [listLoading, setListLoading] = useState(true);
    const [totalUsers, setTotalUsers] = useState(0);
    const [page, setPage] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
    const [sortField, setSortField] = useState('created_at');
    const [sortOrder, setSortOrder] = useState('desc');
    const [activePieIndex, setActivePieIndex] = useState(-1);
    const limit = 50;

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
        }, 350);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // --- LIVE PRESENCE LOGIC ---
    useEffect(() => {
        if (activeTab !== 'live') return;

        // Read from existing global presence channel (maintained by UserPresenceTracker) without tearing it down
        const existingChannel = supabase.getChannels().find(ch => ch.topic === 'realtime:online-users');
        const channel = existingChannel || supabase.channel('online-users');

        const syncPresence = () => {
            const state = channel.presenceState();
            const flattened = [];
            
            Object.keys(state).forEach(key => {
                const presences = state[key];
                if (presences && presences.length > 0) {
                    // In case of multiple tabs for same user, take the latest active
                    const latest = presences.reduce((prev, current) => {
                        return new Date(current.last_active) > new Date(prev.last_active) ? current : prev;
                    });
                    flattened.push(latest);
                }
            });

            setOnlineUsers(flattened);
        };

        syncPresence();
        channel.on('presence', { event: 'sync' }, syncPresence);
        if (!existingChannel) {
            channel.subscribe();
        }
        const interval = setInterval(syncPresence, 5000);

        return () => {
            clearInterval(interval);
            if (!existingChannel) {
                supabase.removeChannel(channel);
            }
        };
    }, [activeTab]);

    // --- FETCH SEGMENTATION STATS ---
    const fetchStats = async () => {
        setStatsLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) return;

            const res = await fetch('/api/admin/user-segmentation', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`
                },
                body: JSON.stringify({ action: 'stats' })
            });

            if (!res.ok) throw new Error('Failed to fetch statistics');
            const data = await res.json();
            if (data.success && data.stats) {
                setSegmentStats(data.stats.counts || {});
                setSignupTrend(data.stats.trend || []);
            }
        } catch (err) {
            console.error('Stats fetch error:', err);
            toast.error('Failed to load user segmentation metrics');
        } finally {
            setStatsLoading(false);
        }
    };

    // --- FETCH SEGMENT USERS LIST ---
    const fetchUsersList = useCallback(async () => {
        setListLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) return;

            const offset = (page - 1) * limit;

            const res = await fetch('/api/admin/user-segmentation', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`
                },
                body: JSON.stringify({
                    action: 'list',
                    segment: activeSegment,
                    search: debouncedSearchTerm,
                    limit,
                    offset,
                    sortField,
                    sortOrder
                })
            });

            if (!res.ok) throw new Error('Failed to fetch users list');
            const data = await res.json();
            if (data.success) {
                setUsersList(data.users);
                setTotalUsers(data.total);
            }
        } catch (err) {
            console.error('Users list fetch error:', err);
            toast.error('Failed to load segment users');
        } finally {
            setListLoading(false);
        }
    }, [activeSegment, page, debouncedSearchTerm, sortField, sortOrder]);

    // Fetch initial segmentation stats once on mount
    useEffect(() => {
        fetchStats();
    }, []);

    // Re-fetch list on filter/page change
    useEffect(() => {
        if (activeTab === 'segmentation') {
            fetchUsersList();
        }
    }, [activeTab, fetchUsersList]);

    // Reset pagination on filter change
    const handleSegmentChange = (segment) => {
        setActiveSegment(segment);
        setPage(1);
    };

    // Toggle sorting parameters
    const handleSort = (field) => {
        if (sortField === field) {
            setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
        } else {
            setSortField(field);
            setSortOrder('desc');
        }
        setPage(1);
    };

    // Export CSV (Server-side action)
    const handleExportCSV = async (exportSegment = activeSegment) => {
        const toastId = toast.loading(`Preparing export for ${SEGMENTS[exportSegment]?.label || 'segment'}...`);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session) {
                toast.dismiss(toastId);
                return;
            }

            // Fetch gzipped CSV directly from server action endpoint
            const res = await fetch('/api/admin/export-users', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${session.access_token}`
                },
                body: JSON.stringify({
                    segment: exportSegment,
                    search: searchTerm
                })
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.error || 'Server error occurred during export');
            }

            // Receive the gzipped CSV blob (transparently decompressed by the browser)
            const blob = await res.blob();
            const link = document.createElement('a');
            const url = URL.createObjectURL(blob);
            link.setAttribute('href', url);
            link.setAttribute('download', `users_${exportSegment}_export_${new Date().toISOString().split('T')[0]}.csv`);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            
            toast.success('Export completed successfully', { id: toastId });
        } catch (err) {
            console.error('CSV export failed:', err);
            toast.error(err.message || 'Failed to export segment data', { id: toastId });
        }
    };

    // Recharts Formatting
    const chartData = useMemo(() => {
        return [
            { name: 'Active Depositors', value: segmentStats.deposited_and_used || 0, desc: 'Deposited & placed orders' },
            { name: 'Idle Depositors', value: segmentStats.deposited_unused || 0, desc: 'Left balance unused, 0 orders' },
            { name: 'Dead Signups', value: segmentStats.never_deposited_or_ordered || 0, desc: 'Never deposited or ordered' },
            { name: 'Browsers', value: segmentStats.browsers || 0, desc: 'Active last 30d, 0 deposits' },
            { name: 'Frequent Buyers', value: segmentStats.frequent_buyers || 0, desc: 'Placed 10+ orders' }
        ];
    }, [segmentStats]);

    // Live Tracker Metrics
    const liveMetrics = useMemo(() => {
        const total = onlineUsers.length;
        const members = onlineUsers.filter(u => !u.is_guest).length;
        const guests = total - members;
        return { total, members, guests };
    }, [onlineUsers]);

    // Track active pie slide hover
    const onPieEnter = useCallback((_, index) => {
        setActivePieIndex(index);
    }, []);

    const onPieLeave = useCallback(() => {
        setActivePieIndex(-1);
    }, []);

    return (
        <div className="space-y-5">
            {/* Segmented View Tabs */}
            <div className="inline-flex items-center bg-white border border-slate-200/80 p-1 rounded-full shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <button
                    type="button"
                    onClick={() => setActiveTab('segmentation')}
                    className={`px-4 py-2 font-medium text-xs sm:text-sm rounded-full transition-colors flex items-center gap-2 ${
                        activeTab === 'segmentation'
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <Activity className="w-4 h-4" />
                    User Segmentation
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('live')}
                    className={`px-4 py-2 font-medium text-xs sm:text-sm rounded-full transition-colors flex items-center gap-2 ${
                        activeTab === 'live'
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                    <Globe className="w-4 h-4" />
                    Live Presence
                    {liveMetrics.total > 0 && (
                        <span className="admin-tabular inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-700">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {liveMetrics.total}
                        </span>
                    )}
                </button>
            </div>

            {/* TAB 1: USER SEGMENTATION */}
            {activeTab === 'segmentation' && (
                <>
                    {/* Segmentation KPI Cards */}
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                        {/* Total Users */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('all')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'all'
                                    ? 'border-indigo-600 ring-2 ring-indigo-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Total Profiles</h3>
                                <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.total_users?.toLocaleString?.() ?? segmentStats.total_users}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">Entire site directory</p>
                            </div>
                        </button>

                        {/* Active Depositors */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('deposited_and_used')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'deposited_and_used'
                                    ? 'border-emerald-600 ring-2 ring-emerald-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Active Depositors</h3>
                                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.deposited_and_used?.toLocaleString?.() ?? segmentStats.deposited_and_used}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">Deposited & ordered</p>
                            </div>
                        </button>

                        {/* Idle Depositors */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('deposited_unused')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'deposited_unused'
                                    ? 'border-amber-600 ring-2 ring-amber-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Idle Depositors</h3>
                                <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.deposited_unused?.toLocaleString?.() ?? segmentStats.deposited_unused}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">Balance unused, 0 orders</p>
                            </div>
                        </button>

                        {/* Dead Signups */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('never_deposited_or_ordered')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'never_deposited_or_ordered'
                                    ? 'border-rose-600 ring-2 ring-rose-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Dead Signups</h3>
                                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.never_deposited_or_ordered?.toLocaleString?.() ?? segmentStats.never_deposited_or_ordered}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">Never deposited</p>
                            </div>
                        </button>

                        {/* Browsers */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('browsers')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'browsers'
                                    ? 'border-sky-600 ring-2 ring-sky-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Active Browsers</h3>
                                <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.browsers?.toLocaleString?.() ?? segmentStats.browsers}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">30d active, 0 deposits</p>
                            </div>
                        </button>

                        {/* Frequent Buyers */}
                        <button
                            type="button"
                            onClick={() => handleSegmentChange('frequent_buyers')}
                            className={`admin-kpi-card text-left p-4 min-h-[108px] flex flex-col justify-between cursor-pointer ${
                                activeSegment === 'frequent_buyers'
                                    ? 'border-violet-600 ring-2 ring-violet-500/20'
                                    : ''
                            }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-xs font-medium text-slate-500">Frequent Buyers</h3>
                                <span className="w-2 h-2 rounded-full bg-violet-500 shrink-0" />
                            </div>
                            <div className="pt-2">
                                <span className="admin-tabular text-2xl font-semibold tracking-tight text-slate-900">
                                    {statsLoading ? '...' : segmentStats.frequent_buyers?.toLocaleString?.() ?? segmentStats.frequent_buyers}
                                </span>
                                <p className="text-[11px] text-slate-400 mt-1 truncate">10+ orders placed</p>
                            </div>
                        </button>
                    </div>

                    {/* Chart Visualizations */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Cohort Distribution Card (Donut / Bar) */}
                        <Card className="admin-bento-card border-0">
                            <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                                <div>
                                    <CardTitle className="text-base font-semibold tracking-tight text-slate-900 flex items-center gap-2">
                                        <Activity className="w-4 h-4 text-indigo-600" />
                                        Cohort Distribution
                                    </CardTitle>
                                    <CardDescription className="text-xs text-slate-500">Visualizing user proportions by lifecycle segment</CardDescription>
                                </div>
                                <div className="flex bg-[#F3F5FA] p-1 rounded-full border border-slate-200/60">
                                    <button
                                        type="button"
                                        onClick={() => setChartType('donut')}
                                        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                                            chartType === 'donut'
                                                ? 'bg-slate-900 text-white shadow-sm'
                                                : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        Donut
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setChartType('bar')}
                                        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
                                            chartType === 'bar'
                                                ? 'bg-slate-900 text-white shadow-sm'
                                                : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        Bar
                                    </button>
                                </div>
                            </CardHeader>
                            <CardContent className="h-72 relative flex items-center justify-center">
                                {statsLoading ? (
                                    <div className="flex items-center gap-2 text-sm text-gray-500">
                                        <RefreshCw className="w-4 h-4 animate-spin" /> Loading chart data...
                                    </div>
                                ) : chartType === 'donut' ? (
                                    <div className="w-full h-full relative">
                                        {/* Center Content Overlay */}
                                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-10">
                                            {activePieIndex === -1 ? (
                                                <>
                                                    <span className="text-3xl font-extrabold text-gray-950">
                                                        {segmentStats.total_users?.toLocaleString()}
                                                    </span>
                                                    <span className="text-xs font-bold text-gray-400 mt-0.5 uppercase tracking-wider">Total Users</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span className="text-3xl font-extrabold" style={{ color: COLORS[activePieIndex % COLORS.length] }}>
                                                        {chartData.filter(d => d.value > 0)[activePieIndex]?.value.toLocaleString()}
                                                    </span>
                                                    <span className="text-xs font-bold text-gray-500 mt-0.5 max-w-[130px] text-center truncate">
                                                        {chartData.filter(d => d.value > 0)[activePieIndex]?.name}
                                                    </span>
                                                </>
                                            )}
                                        </div>

                                        <ResponsiveContainer width="100%" height="100%">
                                            <PieChart>
                                                <defs>
                                                    <linearGradient id="emeraldGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="#34d399" />
                                                        <stop offset="100%" stopColor="#059669" />
                                                    </linearGradient>
                                                    <linearGradient id="amberGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="#fbbf24" />
                                                        <stop offset="100%" stopColor="#d97706" />
                                                    </linearGradient>
                                                    <linearGradient id="roseGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="#fb7185" />
                                                        <stop offset="100%" stopColor="#e11d48" />
                                                    </linearGradient>
                                                    <linearGradient id="cyanGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="#22d3ee" />
                                                        <stop offset="100%" stopColor="#0891b2" />
                                                    </linearGradient>
                                                    <linearGradient id="purpleGrad" x1="0" y1="0" x2="0" y2="1">
                                                        <stop offset="0%" stopColor="#c084fc" />
                                                        <stop offset="100%" stopColor="#7c3aed" />
                                                    </linearGradient>
                                                </defs>
                                                <Pie
                                                    data={chartData.filter(d => d.value > 0)}
                                                    cx="50%"
                                                    cy="50%"
                                                    innerRadius={70}
                                                    outerRadius={95}
                                                    paddingAngle={3}
                                                    dataKey="value"
                                                    onMouseEnter={onPieEnter}
                                                    onMouseLeave={onPieLeave}
                                                    cursor="pointer"
                                                >
                                                    {chartData.filter(d => d.value > 0).map((entry, index) => (
                                                        <Cell key={`cell-${index}`} fill={GRADIENTS[index % GRADIENTS.length]} stroke="#fff" strokeWidth={2} />
                                                    ))}
                                                </Pie>
                                                <Tooltip content={<CustomTooltip />} />
                                            </PieChart>
                                        </ResponsiveContainer>
                                    </div>
                                ) : (
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={chartData} margin={{ top: 20, right: 10, left: 0, bottom: 5 }}>
                                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                                            <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                                            <YAxis tick={{ fontSize: 10, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                                            <Tooltip content={<CustomTooltip />} cursor={{ fill: '#f9fafb' }} />
                                            <Bar dataKey="value" fill="#6366f1" radius={[6, 6, 0, 0]}>
                                                {chartData.map((entry, index) => (
                                                    <Cell key={`cell-${index}`} fill={GRADIENTS[index % GRADIENTS.length]} />
                                                ))}
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                )}
                            </CardContent>
                        </Card>

                        {/* User Signup Growth Trend (Area Chart) */}
                        <Card className="admin-bento-card border-0">
                            <CardHeader>
                                <CardTitle className="text-base font-semibold tracking-tight text-slate-900 flex items-center gap-2">
                                    <TrendingUp className="w-4 h-4 text-indigo-600" />
                                    User Signup Growth Trend
                                </CardTitle>
                                <CardDescription className="text-xs text-slate-500">Daily registration count for the last 14 days</CardDescription>
                            </CardHeader>
                            <CardContent className="h-72">
                                {statsLoading ? (
                                    <div className="flex items-center justify-center h-full gap-2 text-sm text-gray-500">
                                        <RefreshCw className="w-4 h-4 animate-spin" /> Loading trend data...
                                    </div>
                                ) : (
                                    <ResponsiveContainer width="100%" height="100%">
                                        <AreaChart data={signupTrend} margin={{ top: 20, right: 10, left: -20, bottom: 5 }}>
                                            <defs>
                                                <linearGradient id="indigoGrad" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                                                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                                                </linearGradient>
                                                <linearGradient id="emeraldGradArea" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                                                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                                            <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                                            <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                                            <Tooltip content={<CustomTooltip />} />
                                            <Legend verticalAlign="top" height={36} iconType="circle" />
                                            <Area 
                                                type="monotone" 
                                                dataKey="count" 
                                                name="Signups"
                                                stroke="#6366f1" 
                                                strokeWidth={3}
                                                fillOpacity={1} 
                                                fill="url(#indigoGrad)" 
                                            />
                                            <Area 
                                                type="monotone" 
                                                dataKey="depositors" 
                                                name="Active Depositors"
                                                stroke="#10b981" 
                                                strokeWidth={3}
                                                fillOpacity={1} 
                                                fill="url(#emeraldGradArea)" 
                                            />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                )}
                            </CardContent>
                        </Card>
                    </div>

                    {/* Segment Cohort Users Directory Table */}
                    <Card className="admin-bento-card border-0">
                        <CardHeader className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                            <div>
                                <CardTitle className="text-base font-semibold tracking-tight text-slate-900">
                                    {SEGMENTS[activeSegment].label} List
                                </CardTitle>
                                <CardDescription className="text-xs text-slate-500">{SEGMENTS[activeSegment].desc}</CardDescription>
                            </div>
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
                                {/* Segment Selector */}
                                <Select value={activeSegment} onValueChange={handleSegmentChange}>
                                    <SelectTrigger className="w-full sm:w-48 h-10 bg-white border-gray-200">
                                        <SelectValue placeholder="Select segment" />
                                    </SelectTrigger>
                                    <SelectContent className="bg-white/95 backdrop-blur-md">
                                        <SelectItem value="all">Total Profiles</SelectItem>
                                        <SelectItem value="deposited_and_used">Active Depositors</SelectItem>
                                        <SelectItem value="deposited_unused">Idle Depositors</SelectItem>
                                        <SelectItem value="never_deposited_or_ordered">Dead Signups</SelectItem>
                                        <SelectItem value="browsers">Active Browsers</SelectItem>
                                        <SelectItem value="frequent_buyers">Frequent Buyers</SelectItem>
                                    </SelectContent>
                                </Select>

                                {/* Search Input */}
                                <div className="relative flex-1 sm:w-64 w-full">
                                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                                    <Input
                                        placeholder="Search segment..."
                                        value={searchTerm}
                                        onChange={(e) => {
                                            setSearchTerm(e.target.value);
                                            setPage(1);
                                        }}
                                        className="pl-9 h-10 w-full bg-white"
                                    />
                                </div>

                                {/* Export Segment Dropdown */}
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="outline" size="sm" className="h-10 shrink-0 select-none bg-white">
                                            <Download className="w-4 h-4 mr-2" />
                                            Export Segment
                                            <ChevronDown className="w-3 h-3 ml-2 text-gray-400" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="w-56 bg-white/95 backdrop-blur-md">
                                        <DropdownMenuItem onClick={() => handleExportCSV('all')} className="cursor-pointer">
                                            Export Total Profiles
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleExportCSV('deposited_and_used')} className="cursor-pointer">
                                            Export Active Depositors
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleExportCSV('deposited_unused')} className="cursor-pointer">
                                            Export Idle Depositors
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleExportCSV('never_deposited_or_ordered')} className="cursor-pointer">
                                            Export Dead Signups
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleExportCSV('browsers')} className="cursor-pointer">
                                            Export Active Browsers
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => handleExportCSV('frequent_buyers')} className="cursor-pointer">
                                            Export Frequent Buyers
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                        </CardHeader>
                        <CardContent className="p-0 overflow-x-auto">
                            <table className="w-full text-left border-collapse min-w-[800px]">
                                <thead>
                                    <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase">
                                        <th 
                                            onClick={() => handleSort('name')}
                                            className="px-6 py-4 cursor-pointer hover:bg-gray-100 transition-colors"
                                        >
                                            Name <ArrowUpDown className="w-3.5 h-3.5 inline ml-1" />
                                        </th>
                                        <th 
                                            onClick={() => handleSort('email')}
                                            className="px-6 py-4 cursor-pointer hover:bg-gray-100 transition-colors"
                                        >
                                            Email <ArrowUpDown className="w-3.5 h-3.5 inline ml-1" />
                                        </th>
                                        <th className="px-6 py-4">Phone</th>
                                        <th 
                                            onClick={() => handleSort('balance')}
                                            className="px-6 py-4 cursor-pointer hover:bg-gray-100 transition-colors"
                                        >
                                            Balance <ArrowUpDown className="w-3.5 h-3.5 inline ml-1" />
                                        </th>
                                        <th 
                                            onClick={() => handleSort('total_spend')}
                                            className="px-6 py-4 cursor-pointer hover:bg-gray-100 transition-colors"
                                        >
                                            Spend <ArrowUpDown className="w-3.5 h-3.5 inline ml-1" />
                                        </th>
                                        <th className="px-6 py-4 text-center">Deposits</th>
                                        <th className="px-6 py-4 text-center">Orders</th>
                                        <th 
                                            onClick={() => handleSort('last_active')}
                                            className="px-6 py-4 cursor-pointer hover:bg-gray-100 transition-colors"
                                        >
                                            Last Active <ArrowUpDown className="w-3.5 h-3.5 inline ml-1" />
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="text-sm divide-y divide-gray-100">
                                    {listLoading ? (
                                        <tr>
                                            <td colSpan={8} className="text-center py-8 text-gray-500">
                                                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-600" />
                                                Loading segment users...
                                            </td>
                                        </tr>
                                    ) : usersList.length === 0 ? (
                                        <tr>
                                            <td colSpan={8} className="text-center py-8 text-gray-500">
                                                No users found matching this cohort criteria.
                                            </td>
                                        </tr>
                                    ) : (
                                        usersList.map((user) => (
                                            <tr key={user.id} className="hover:bg-gray-50/50 transition-colors">
                                                <td className="px-6 py-4 font-semibold text-gray-900">{user.name}</td>
                                                <td className="px-6 py-4 text-gray-600 break-all">{user.email}</td>
                                                <td className="px-6 py-4 text-gray-500">{user.phone_number || 'N/A'}</td>
                                                <td className="px-6 py-4 font-medium text-gray-900">₵{user.balance?.toFixed(2) || '0.00'}</td>
                                                <td className="px-6 py-4 font-medium text-indigo-600">₵{user.total_spend?.toFixed(2) || '0.00'}</td>
                                                <td className="px-6 py-4 text-center font-bold text-emerald-600">{user.approved_deposits_count}</td>
                                                <td className="px-6 py-4 text-center font-bold text-gray-700">{user.total_orders_count}</td>
                                                <td className="px-6 py-4 text-gray-500 text-xs">
                                                    {user.last_active ? new Date(user.last_active).toLocaleString() : 'Never'}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </CardContent>
                        {/* Pagination footer */}
                        <div className="p-4 border-t border-gray-100 flex items-center justify-between">
                            <span className="text-xs text-gray-500">
                                Showing {usersList.length > 0 ? (page - 1) * limit + 1 : 0} to {Math.min(page * limit, totalUsers)} of {totalUsers}
                            </span>
                            <div className="flex gap-2">
                                <Button 
                                    onClick={() => setPage(p => Math.max(1, p - 1))}
                                    disabled={page === 1}
                                    variant="outline" 
                                    size="sm"
                                >
                                    Previous
                                </Button>
                                <Button 
                                    onClick={() => setPage(p => p + 1)}
                                    disabled={page * limit >= totalUsers}
                                    variant="outline" 
                                    size="sm"
                                >
                                    Next
                                </Button>
                            </div>
                        </div>
                    </Card>
                </>
            )}

            {/* TAB 2: LIVE PRESENCE */}
            {activeTab === 'live' && (
                <>
                    {/* Live Statistics Cards */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        <Card className="shadow-sm border-l-4 border-l-indigo-600">
                            <CardContent className="p-6 flex items-center justify-between">
                                <div>
                                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Online</p>
                                    <h3 className="text-3xl font-bold text-gray-900 mt-1">{liveMetrics.total}</h3>
                                </div>
                                <span className="p-3 bg-indigo-50 text-indigo-600 rounded-full">
                                    <Globe className="w-6 h-6" />
                                </span>
                            </CardContent>
                        </Card>
                        
                        <Card className="shadow-sm border-l-4 border-l-emerald-600">
                            <CardContent className="p-6 flex items-center justify-between">
                                <div>
                                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Members Active</p>
                                    <h3 className="text-3xl font-bold text-gray-900 mt-1">{liveMetrics.members}</h3>
                                </div>
                                <span className="p-3 bg-emerald-50 text-emerald-600 rounded-full">
                                    <Users className="w-6 h-6" />
                                </span>
                            </CardContent>
                        </Card>

                        <Card className="shadow-sm border-l-4 border-l-cyan-600">
                            <CardContent className="p-6 flex items-center justify-between">
                                <div>
                                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Guest Visitors</p>
                                    <h3 className="text-3xl font-bold text-gray-900 mt-1">{liveMetrics.guests}</h3>
                                </div>
                                <span className="p-3 bg-cyan-50 text-cyan-600 rounded-full">
                                    <Compass className="w-6 h-6" />
                                </span>
                            </CardContent>
                        </Card>
                    </div>

                    {/* Live Online Users Table */}
                    <Card className="shadow-sm">
                        <CardHeader>
                            <CardTitle className="text-base font-bold flex items-center gap-2">
                                <Globe className="w-5 h-5 text-green-500" />
                                Real-Time Visitors
                            </CardTitle>
                            <CardDescription>Currently online users tracked dynamically using Realtime Presence channels</CardDescription>
                        </CardHeader>
                        <CardContent className="p-0 overflow-x-auto">
                            <table className="w-full text-left border-collapse min-w-[800px]">
                                <thead>
                                    <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-600 uppercase">
                                        <th className="px-6 py-4">Visitor</th>
                                        <th className="px-6 py-4">Location</th>
                                        <th className="px-6 py-4">Current Page</th>
                                        <th className="px-6 py-4">Device / Browser</th>
                                        <th className="px-6 py-4">Status</th>
                                        <th className="px-6 py-4">Last Activity</th>
                                    </tr>
                                </thead>
                                <tbody className="text-sm divide-y divide-gray-100">
                                    {onlineUsers.length === 0 ? (
                                        <tr>
                                            <td colSpan={6} className="text-center py-12 text-gray-500">
                                                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-600" />
                                                Waiting for presence ping...
                                            </td>
                                        </tr>
                                    ) : (
                                        onlineUsers.map((visitor) => (
                                            <tr key={visitor.user_id} className="hover:bg-gray-50/50 transition-colors">
                                                <td className="px-6 py-4">
                                                    <div className="flex flex-col">
                                                        <span className="font-semibold text-gray-900 flex items-center gap-2">
                                                            {visitor.name}
                                                            {visitor.role === 'admin' && (
                                                                <span className="bg-purple-100 text-purple-700 text-[10px] font-bold px-1.5 py-0.5 rounded">Admin</span>
                                                            )}
                                                            {visitor.is_guest && (
                                                                <span className="bg-gray-100 text-gray-600 text-[10px] font-medium px-1.5 py-0.5 rounded">Guest</span>
                                                            )}
                                                        </span>
                                                        <span className="text-xs text-gray-500 mt-0.5 break-all">{visitor.email}</span>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <div className="flex items-center gap-2 text-gray-700 font-medium">
                                                        <span className="text-lg" title={visitor.country_code}>
                                                            {getFlagEmoji(visitor.country_code)}
                                                        </span>
                                                        <span>{visitor.city}, {visitor.country}</span>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <a 
                                                        href={visitor.current_page} 
                                                        target="_blank" 
                                                        rel="noreferrer"
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 border border-indigo-100 rounded text-indigo-700 text-xs font-semibold hover:bg-indigo-100 transition-colors"
                                                    >
                                                        {visitor.current_page}
                                                        <ExternalLink className="w-3 h-3" />
                                                    </a>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <div className="flex items-center gap-2 text-gray-600 text-xs">
                                                        <Monitor className="w-3.5 h-3.5" />
                                                        <span>{visitor.device} ({visitor.browser})</span>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <span className="inline-flex items-center gap-1 text-green-700 text-xs font-semibold">
                                                        <span className="h-1.5 w-1.5 rounded-full bg-green-500"></span>
                                                        Active
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-xs text-gray-500">
                                                    {new Date(visitor.last_active).toLocaleTimeString()}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </CardContent>
                    </Card>
                </>
            )}
        </div>
    );
}
