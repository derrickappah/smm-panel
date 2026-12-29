import React, { useState, useEffect } from 'react';
import { Bot, Plus, X, Save, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface AiSettingsState {
  enabled: boolean;
  audience: 'all' | 'selected' | 'none';
  allowed_emails: string[];
  model: string;
  auto_escalate: boolean;
  custom_instructions: string;
  max_tokens: number;
}

const DEFAULT_SETTINGS: AiSettingsState = {
  enabled: true,
  audience: 'selected',
  allowed_emails: [],
  model: 'claude-opus-5-5',
  auto_escalate: true,
  custom_instructions: '',
  max_tokens: 450,
};

export const AiSupportSettings: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<AiSettingsState>(DEFAULT_SETTINGS);
  const [emailInput, setEmailInput] = useState('');

  useEffect(() => {
    const loadSettings = async () => {
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from('ai_support_settings')
          .select('enabled, audience, allowed_emails, model, auto_escalate, custom_instructions, max_tokens')
          .eq('id', 1)
          .maybeSingle();

        if (error) throw error;
        if (data) {
          setSettings({
            enabled: Boolean(data.enabled),
            audience: (data.audience as AiSettingsState['audience']) || 'selected',
            allowed_emails: Array.isArray(data.allowed_emails) ? data.allowed_emails : [],
            model: data.model || 'claude-opus-5-5',
            auto_escalate: data.auto_escalate !== false,
            custom_instructions: data.custom_instructions || '',
            max_tokens: Number(data.max_tokens) || 450,
          });
        }
      } catch (err) {
        console.error('Failed to load AI support settings:', err);
        toast.error('Failed to load AI support settings');
      } finally {
        setLoading(false);
      }
    };
    loadSettings();
  }, []);

  const handleAddEmails = () => {
    const raw = emailInput
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e && e.includes('@'));

    if (raw.length === 0) {
      toast.error('Enter a valid email address');
      return;
    }

    const merged = Array.from(new Set([...settings.allowed_emails, ...raw]));
    setSettings((prev) => ({ ...prev, allowed_emails: merged }));
    setEmailInput('');
  };

  const handleRemoveEmail = (email: string) => {
    setSettings((prev) => ({
      ...prev,
      allowed_emails: prev.allowed_emails.filter((e) => e !== email),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const { error } = await supabase
        .from('ai_support_settings')
        .upsert({
          id: 1,
          enabled: settings.enabled,
          audience: settings.audience,
          allowed_emails: settings.allowed_emails,
          model: settings.model,
          auto_escalate: settings.auto_escalate,
          custom_instructions: settings.custom_instructions,
          max_tokens: settings.max_tokens,
          updated_at: new Date().toISOString(),
        });

      if (error) throw error;
      toast.success('AI Support settings saved');
    } catch (err) {
      console.error('Failed to save AI support settings:', err);
      toast.error('Failed to save AI support settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto">
      <div className="admin-bento-card bg-white p-6 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">AI Support Settings</h2>
              <p className="text-xs text-slate-500">
                Control who receives AI live chat replies, escalation behavior, and custom knowledge.
              </p>
            </div>
          </div>
          <Button onClick={handleSave} disabled={saving || loading} className="gap-1.5">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Settings
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading settings...
          </div>
        ) : (
          <div className="space-y-5">
            {/* Master Toggle */}
            <div className="flex items-center justify-between rounded-lg border p-4 bg-slate-50/70">
              <div>
                <Label className="text-sm font-semibold">Enable AI Auto-Reply</Label>
                <p className="text-xs text-slate-500 mt-0.5">
                  Master switch for automatic Claude responses in live chat
                </p>
              </div>
              <Switch
                checked={settings.enabled}
                onCheckedChange={(checked) => setSettings((prev) => ({ ...prev, enabled: checked }))}
              />
            </div>

            {/* Audience Selector */}
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Who should AI reply to?</Label>
              <Select
                value={settings.audience}
                onValueChange={(val) =>
                  setSettings((prev) => ({ ...prev, audience: val as AiSettingsState['audience'] }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="selected">Selected Users Only (Allowlist)</SelectItem>
                  <SelectItem value="all">All Users</SelectItem>
                  <SelectItem value="none">No One (Paused)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Allowed Emails (shown when audience === 'selected') */}
            {settings.audience === 'selected' && (
              <div className="space-y-2 rounded-lg border p-4 bg-indigo-50/30">
                <Label className="text-sm font-semibold">Allowed User Emails</Label>
                <p className="text-xs text-slate-500">
                  Only these users will receive AI replies. Everyone else goes straight to human admins.
                </p>
                <div className="flex gap-2 mt-2">
                  <Input
                    type="email"
                    placeholder="user@example.com (comma-separated for multiple)"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddEmails();
                      }
                    }}
                  />
                  <Button type="button" variant="secondary" onClick={handleAddEmails} className="shrink-0 gap-1">
                    <Plus className="h-4 w-4" />
                    Add
                  </Button>
                </div>
                {settings.allowed_emails.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {settings.allowed_emails.map((email) => (
                      <Badge
                        key={email}
                        variant="secondary"
                        className="pl-2.5 pr-1 py-1 gap-1 text-xs bg-white border border-indigo-200 text-indigo-800"
                      >
                        {email}
                        <button
                          type="button"
                          onClick={() => handleRemoveEmail(email)}
                          className="ml-0.5 rounded-full p-0.5 hover:bg-indigo-100"
                          aria-label={`Remove ${email}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-amber-600 pt-1">
                    No emails added yet — AI will not reply to anyone until you add at least one email.
                  </p>
                )}
              </div>
            )}

            {/* Auto Escalate */}
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div>
                <Label className="text-sm font-semibold">Auto-Escalate to Human</Label>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pause AI and flag chat as high-priority for refunds, missing deposits, or complaints
                </p>
              </div>
              <Switch
                checked={settings.auto_escalate}
                onCheckedChange={(checked) =>
                  setSettings((prev) => ({ ...prev, auto_escalate: checked }))
                }
              />
            </div>

            {/* Model & Max Tokens */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-sm font-semibold">AI Model</Label>
                <Select
                  value={settings.model}
                  onValueChange={(val) => setSettings((prev) => ({ ...prev, model: val }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="gemini-2.5-flash">Gemini 2.5 Flash (Recommended)</SelectItem>
                    <SelectItem value="gemini-2.5-flash-lite">Gemini 2.5 Flash-Lite (Cheapest)</SelectItem>
                    <SelectItem value="claude-haiku-4-5-20251001">Claude Haiku 4.5</SelectItem>
                    <SelectItem value="claude-sonnet-4-5-20250929">Claude Sonnet 4.5</SelectItem>
                    <SelectItem value="claude-opus-5-5">Claude Opus 5.5</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-sm font-semibold">Max Reply Length (Tokens)</Label>
                <Input
                  type="number"
                  min={100}
                  max={1500}
                  step={50}
                  value={settings.max_tokens}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, max_tokens: Number(e.target.value) || 450 }))
                  }
                />
              </div>
            </div>

            {/* Custom Instructions */}
            <div className="space-y-1.5">
              <Label className="text-sm font-semibold">Custom Knowledge & Instructions</Label>
              <Textarea
                rows={5}
                placeholder="e.g., Deposits via MoMo usually reflect in 1-5 minutes. Refill guarantee applies to refill-labeled services for 30 days..."
                value={settings.custom_instructions}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, custom_instructions: e.target.value }))
                }
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AiSupportSettings;
