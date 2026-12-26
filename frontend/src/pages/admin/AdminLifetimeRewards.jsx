import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import {
  Gift,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  Save,
  Loader2,
  Calendar,
  Users,
  Coins,
  Award,
  Power,
  Shield,
} from 'lucide-react';

const AVAILABLE_ROLES = [
  { id: 'user', label: 'Users' },
  { id: 'seller', label: 'Sellers' },
  { id: 'admin', label: 'Admins' },
];
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const toDateTimeLocal = (isoString) => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const formatGhs = (val) => {
  const num = Number(val) || 0;
  return `GH₵${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const AdminLifetimeRewards = () => {
  const queryClient = useQueryClient();

  // Settings form state
  const [isEnabled, setIsEnabled] = useState(true);
  const [startsAtLocal, setStartsAtLocal] = useState('');
  const [allowedRoles, setAllowedRoles] = useState(['user', 'seller', 'admin']);

  // Add tier form state
  const [newTarget, setNewTarget] = useState('');
  const [newReward, setNewReward] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [editTarget, setEditTarget] = useState('');
  const [editReward, setEditReward] = useState('');

  // Selected user for inspecting qualifying deposits since starts_at
  const [selectedUser, setSelectedUser] = useState(null);

  // Fetch settings
  const { data: settings, isLoading: loadingSettings } = useQuery({
    queryKey: ['admin-lifetime-reward-settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lifetime_reward_settings')
        .select('*')
        .eq('id', 1)
        .single();
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (settings) {
      setIsEnabled(Boolean(settings.is_enabled));
      setStartsAtLocal(toDateTimeLocal(settings.starts_at));
      setAllowedRoles(
        Array.isArray(settings.allowed_roles)
          ? settings.allowed_roles
          : ['user', 'seller', 'admin']
      );
    }
  }, [settings]);

  const toggleRole = (roleId) => {
    setAllowedRoles((prev) =>
      prev.includes(roleId) ? prev.filter((r) => r !== roleId) : [...prev, roleId]
    );
  };

  // Fetch tiers
  const { data: tiers = [], isLoading: loadingTiers } = useQuery({
    queryKey: ['admin-lifetime-reward-tiers'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lifetime_reward_tiers')
        .select('*')
        .order('target_amount', { ascending: true });
      if (error) throw error;
      return data || [];
    },
  });

  // Fetch recent claims
  const { data: claims = [], isLoading: loadingClaims } = useQuery({
    queryKey: ['admin-lifetime-reward-claims'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lifetime_reward_claims')
        .select(`
          id,
          user_id,
          target_amount_snapshot,
          reward_amount,
          claimed_at,
          profiles:user_id (email, name)
        `)
        .order('claimed_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data || [];
    },
  });

  // Fetch qualifying deposits for the selected user since starts_at
  const { data: userDeposits = [], isLoading: loadingUserDeposits } = useQuery({
    queryKey: ['admin-lifetime-user-deposits', selectedUser?.id, settings?.starts_at],
    queryFn: async () => {
      let query = supabase
        .from('transactions')
        .select('id, amount, deposit_method, status, description, created_at')
        .eq('user_id', selectedUser.id)
        .eq('type', 'deposit')
        .eq('status', 'approved')
        .gt('amount', 0)
        .order('created_at', { ascending: false });

      if (settings?.starts_at) {
        query = query.gte('created_at', settings.starts_at);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data || []).filter((tx) => tx.deposit_method !== 'ref_bonus');
    },
    enabled: Boolean(selectedUser?.id),
  });

  const userDepositsTotal = userDeposits.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);

  // Update settings mutation
  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      const parsedDate = startsAtLocal ? new Date(startsAtLocal) : new Date();
      if (Number.isNaN(parsedDate.getTime())) {
        throw new Error('Invalid start date');
      }
      const { error } = await supabase
        .from('lifetime_reward_settings')
        .update({
          is_enabled: isEnabled,
          starts_at: parsedDate.toISOString(),
          allowed_roles: allowedRoles,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Lifetime reward settings saved');
      queryClient.invalidateQueries({ queryKey: ['admin-lifetime-reward-settings'] });
      queryClient.invalidateQueries({ queryKey: ['lifetime-rewards-progress'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save settings'),
  });

  // Add tier mutation
  const addTierMutation = useMutation({
    mutationFn: async () => {
      const target = parseFloat(newTarget);
      const reward = parseFloat(newReward);
      if (!target || target <= 0) throw new Error('Target deposit must be greater than 0');
      if (!reward || reward <= 0) throw new Error('Bonus reward must be greater than 0');

      const { error } = await supabase.from('lifetime_reward_tiers').insert({
        target_amount: target,
        reward_amount: reward,
        is_active: true,
      });
      if (error) {
        if (error.code === '23505') {
          throw new Error(`A tier for GH₵${target} already exists`);
        }
        throw error;
      }
    },
    onSuccess: () => {
      toast.success('Milestone tier added');
      setNewTarget('');
      setNewReward('');
      queryClient.invalidateQueries({ queryKey: ['admin-lifetime-reward-tiers'] });
      queryClient.invalidateQueries({ queryKey: ['lifetime-rewards-progress'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to add tier'),
  });

  // Update tier mutation
  const updateTierMutation = useMutation({
    mutationFn: async ({ id, target_amount, reward_amount, is_active }) => {
      const payload = { updated_at: new Date().toISOString() };
      if (target_amount !== undefined) payload.target_amount = parseFloat(target_amount);
      if (reward_amount !== undefined) payload.reward_amount = parseFloat(reward_amount);
      if (is_active !== undefined) payload.is_active = is_active;

      const { error } = await supabase
        .from('lifetime_reward_tiers')
        .update(payload)
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Tier updated');
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ['admin-lifetime-reward-tiers'] });
      queryClient.invalidateQueries({ queryKey: ['lifetime-rewards-progress'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to update tier'),
  });

  // Delete tier mutation
  const deleteTierMutation = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('lifetime_reward_tiers')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Tier deleted');
      queryClient.invalidateQueries({ queryKey: ['admin-lifetime-reward-tiers'] });
      queryClient.invalidateQueries({ queryKey: ['lifetime-rewards-progress'] });
    },
    onError: (err) => {
      if (err?.code === '23503') {
        toast.error('Cannot delete a tier that users have already claimed. Toggle it off instead.');
      } else {
        toast.error(err.message || 'Failed to delete tier');
      }
    },
  });

  const totalClaims = claims.length;
  const totalBonusPaid = claims.reduce((sum, c) => sum + (Number(c.reward_amount) || 0), 0);
  const uniqueClaimants = new Set(claims.map((c) => c.user_id)).size;

  const startEditing = (tier) => {
    setEditingId(tier.id);
    setEditTarget(String(tier.target_amount));
    setEditReward(String(tier.reward_amount));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Gift className="w-6 h-6 text-purple-600" />
            Lifetime Deposit Rewards
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Configure cumulative deposit milestones (counted from the launch date) that users can manually claim.
          </p>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="admin-bento-card p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-purple-100 text-purple-600 flex items-center justify-center">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Total Claims</p>
            <p className="text-2xl font-bold text-slate-900">{totalClaims}</p>
          </div>
        </div>

        <div className="admin-bento-card p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Total Bonus Paid</p>
            <p className="text-2xl font-bold text-slate-900">{formatGhs(totalBonusPaid)}</p>
          </div>
        </div>

        <div className="admin-bento-card p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Unique Claimants</p>
            <p className="text-2xl font-bold text-slate-900">{uniqueClaimants}</p>
          </div>
        </div>
      </div>

      {/* Global Settings Card */}
      <div className="admin-bento-card p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <Power className="w-5 h-5 text-purple-600" />
            <div>
              <h3 className="font-semibold text-slate-900">Program Settings</h3>
              <p className="text-xs text-slate-500">
                Only approved deposits created on or after the start date count toward milestones.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600">
              {isEnabled ? 'Enabled' : 'Disabled'}
            </span>
            <Switch
              checked={isEnabled}
              onCheckedChange={setIsEnabled}
              disabled={loadingSettings}
            />
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-slate-500" />
              Allowed Roles
            </Label>
            <div className="flex flex-wrap gap-2">
              {AVAILABLE_ROLES.map((role) => {
                const selected = allowedRoles.includes(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    disabled={loadingSettings}
                    onClick={() => toggleRole(role.id)}
                    className={[
                      'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all',
                      selected
                        ? 'bg-purple-50 border-purple-500 text-purple-700 shadow-sm'
                        : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300',
                    ].join(' ')}
                  >
                    <span
                      className={[
                        'w-4 h-4 rounded flex items-center justify-center border',
                        selected
                          ? 'bg-purple-600 border-purple-600 text-white'
                          : 'border-slate-300 bg-white',
                      ].join(' ')}
                    >
                      {selected && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    {role.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400">
              Only users with a selected role will see the floating gift icon and be able to claim rewards.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div className="space-y-1.5">
              <Label htmlFor="starts-at" className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Count Deposits Starting From
              </Label>
              <Input
                id="starts-at"
                type="datetime-local"
                value={startsAtLocal}
                onChange={(e) => setStartsAtLocal(e.target.value)}
                disabled={loadingSettings}
              />
            </div>

            <div className="flex justify-start sm:justify-end">
              <Button
                onClick={() => saveSettingsMutation.mutate()}
                disabled={saveSettingsMutation.isPending || loadingSettings}
                className="bg-purple-600 hover:bg-purple-700 text-white"
              >
                {saveSettingsMutation.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Save className="w-4 h-4 mr-2" />
                )}
                Save Settings
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Milestone Tiers Card */}
      <div className="admin-bento-card p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="font-semibold text-slate-900">Milestone Rules</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Example: Deposit GH₵50 → +GH₵5, GH₵100 → +GH₵10, GH₵200 → +GH₵10. The floating gift icon is hidden for users until at least one active tier is added.
          </p>
        </div>

        {/* Add Tier Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addTierMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-slate-50 p-4 rounded-2xl border border-slate-100"
        >
          <div className="space-y-1.5">
            <Label htmlFor="new-target" className="text-xs font-semibold text-slate-700">
              Target Deposit (GH₵)
            </Label>
            <Input
              id="new-target"
              type="number"
              step="0.01"
              min="1"
              placeholder="e.g. 50"
              value={newTarget}
              onChange={(e) => setNewTarget(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-reward" className="text-xs font-semibold text-slate-700">
              Bonus Reward (GH₵)
            </Label>
            <Input
              id="new-reward"
              type="number"
              step="0.01"
              min="0.01"
              placeholder="e.g. 5"
              value={newReward}
              onChange={(e) => setNewReward(e.target.value)}
              required
            />
          </div>

          <Button
            type="submit"
            disabled={addTierMutation.isPending}
            className="bg-purple-600 hover:bg-purple-700 text-white"
          >
            {addTierMutation.isPending ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Plus className="w-4 h-4 mr-2" />
            )}
            Add Milestone
          </Button>
        </form>

        {/* Tiers Table */}
        {loadingTiers ? (
          <div className="py-8 text-center text-sm text-slate-400">Loading milestones...</div>
        ) : tiers.length === 0 ? (
          <div className="py-10 text-center border-2 border-dashed border-slate-200 rounded-2xl">
            <Gift className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-600">No milestone rules configured yet</p>
            <p className="text-xs text-slate-400 mt-1">
              Add your first tier above (e.g. GH₵50 → +GH₵5) to make the gift icon visible to users.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-500 uppercase">
                  <th className="py-3 px-3">Deposit Target</th>
                  <th className="py-3 px-3">Bonus Reward</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tiers.map((tier) => {
                  const isEditing = editingId === tier.id;
                  return (
                    <tr key={tier.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        {isEditing ? (
                          <Input
                            type="number"
                            step="0.01"
                            min="1"
                            value={editTarget}
                            onChange={(e) => setEditTarget(e.target.value)}
                            className="w-32 h-8"
                          />
                        ) : (
                          formatGhs(tier.target_amount)
                        )}
                      </td>
                      <td className="py-3 px-3 font-bold text-purple-600">
                        {isEditing ? (
                          <Input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={editReward}
                            onChange={(e) => setEditReward(e.target.value)}
                            className="w-32 h-8"
                          />
                        ) : (
                          `+ ${formatGhs(tier.reward_amount)}`
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <Switch
                          checked={tier.is_active}
                          onCheckedChange={(checked) =>
                            updateTierMutation.mutate({ id: tier.id, is_active: checked })
                          }
                        />
                      </td>
                      <td className="py-3 px-3 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateTierMutation.mutate({
                                  id: tier.id,
                                  target_amount: editTarget,
                                  reward_amount: editReward,
                                })
                              }
                            >
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditingId(null)}
                            >
                              <X className="w-3.5 h-3.5 text-slate-500" />
                            </Button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => startEditing(tier)}
                              title="Edit tier"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-600" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                if (window.confirm('Delete this milestone tier?')) {
                                  deleteTierMutation.mutate(tier.id);
                                }
                              }}
                              title="Delete tier"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-red-500" />
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Claims Log */}
      <div className="admin-bento-card p-5 sm:p-6 space-y-4">
        <h3 className="font-semibold text-slate-900">Recent Claims</h3>
        {loadingClaims ? (
          <div className="py-6 text-center text-sm text-slate-400">Loading claims...</div>
        ) : claims.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">
            No lifetime rewards have been claimed yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-500 uppercase">
                  <th className="py-2.5 px-3">User</th>
                  <th className="py-2.5 px-3">Milestone</th>
                  <th className="py-2.5 px-3">Bonus Paid</th>
                  <th className="py-2.5 px-3">Claimed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {claims.map((claim) => (
                  <tr
                    key={claim.id}
                    onClick={() =>
                      setSelectedUser({
                        id: claim.user_id,
                        name: claim.profiles?.name || 'User',
                        email: claim.profiles?.email || '',
                      })
                    }
                    className="hover:bg-purple-50/50 cursor-pointer transition-colors"
                    title="Click to view qualifying deposits"
                  >
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-purple-700 hover:underline">
                        {claim.profiles?.name || 'User'}
                      </div>
                      <div className="text-xs text-slate-500">{claim.profiles?.email}</div>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-700">
                      {formatGhs(claim.target_amount_snapshot)}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-emerald-600">
                      + {formatGhs(claim.reward_amount)}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-500">
                      {new Date(claim.claimed_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* User Qualifying Deposits Dialog */}
      <Dialog open={Boolean(selectedUser)} onOpenChange={(open) => !open && setSelectedUser(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-slate-900">
              {selectedUser?.name} — Qualifying Deposits
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              {selectedUser?.email}
              {settings?.starts_at && (
                <> • Approved deposits since {new Date(settings.starts_at).toLocaleString()}</>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center justify-between bg-purple-50 border border-purple-100 rounded-xl px-4 py-3 text-sm">
            <span className="font-medium text-purple-900">
              Total Qualifying ({userDeposits.length} deposit{userDeposits.length === 1 ? '' : 's'})
            </span>
            <span className="text-base font-extrabold text-purple-700">
              {formatGhs(userDepositsTotal)}
            </span>
          </div>

          <div className="overflow-y-auto flex-1 -mx-1 px-1">
            {loadingUserDeposits ? (
              <div className="py-10 flex items-center justify-center text-sm text-slate-400 gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading deposits...
              </div>
            ) : userDeposits.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-400">
                No qualifying deposits found since the program start date.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-500 uppercase">
                    <th className="py-2 px-2">Date</th>
                    <th className="py-2 px-2">Method</th>
                    <th className="py-2 px-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {userDeposits.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-2 text-xs text-slate-600">
                        {new Date(tx.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium capitalize">
                          {tx.deposit_method || 'deposit'}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-semibold text-slate-900">
                        {formatGhs(tx.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminLifetimeRewards;
