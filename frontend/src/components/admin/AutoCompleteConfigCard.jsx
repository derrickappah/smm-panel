import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Timer, CheckCircle2 } from 'lucide-react';

const PRESET_MINUTES = [
  { label: '30s', value: '0.5' },
  { label: '1m', value: '1' },
  { label: '2m', value: '2' },
  { label: '5m', value: '5' },
  { label: '15m', value: '15' },
];

/**
 * Reusable admin configuration card for timed order auto-completion.
 * Used in Service Create/Edit and Promotion Package Create/Edit forms.
 */
const AutoCompleteConfigCard = ({
  enabled = false,
  minutes = '1',
  onChange,
  hasProvider = false,
}) => {
  const handleToggle = (checked) => {
    const num = Number(minutes);
    onChange({
      auto_complete_enabled: Boolean(checked),
      auto_complete_minutes: Number.isFinite(num) && num > 0 ? minutes : '1',
    });
  };

  const handleMinutesChange = (nextMinutes) => {
    onChange({
      auto_complete_enabled: Boolean(enabled),
      auto_complete_minutes: nextMinutes,
    });
  };

  const parsedMinutes = Number(minutes);
  const validMinutes = Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? parsedMinutes : 1;

  return (
    <div className="p-4 border-2 border-indigo-200/80 rounded-xl bg-indigo-50/40 space-y-3">
      <div className="flex items-start sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5">
          <div className="p-1.5 bg-indigo-600 text-white rounded-lg shrink-0 mt-0.5 sm:mt-0">
            <Timer className="w-4 h-4" />
          </div>
          <div>
            <Label className="text-sm font-semibold text-indigo-950">
              Auto-Complete Orders
            </Label>
            <p className="text-xs text-indigo-800/90">
              Automatically mark placed orders as completed after the configured delay from order placement.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {enabled && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {validMinutes} min
            </span>
          )}
          <Switch
            checked={Boolean(enabled)}
            onCheckedChange={handleToggle}
            aria-label="Toggle Auto-Complete Orders"
          />
        </div>
      </div>

      {enabled && (
        <div className="space-y-2.5 pt-1">
          <div className="grid sm:grid-cols-2 gap-3 items-end">
            <div>
              <Label className="text-xs font-medium text-gray-700 mb-1 block">
                Time to Complete (Minutes)
              </Label>
              <Input
                type="number"
                step="0.5"
                min="0.1"
                placeholder="1"
                value={minutes ?? '1'}
                onChange={(e) => handleMinutesChange(e.target.value)}
                className="bg-white text-sm"
                required
              />
            </div>
            <div className="flex flex-wrap gap-1.5 pb-0.5">
              {PRESET_MINUTES.map((preset) => (
                <Button
                  key={preset.value}
                  type="button"
                  size="sm"
                  variant={String(minutes) === preset.value ? 'default' : 'outline'}
                  onClick={() => handleMinutesChange(preset.value)}
                  className={
                    String(minutes) === preset.value
                      ? 'h-8 px-2.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white'
                      : 'h-8 px-2.5 text-xs bg-white border-indigo-200 text-indigo-900 hover:bg-indigo-100/60'
                  }
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

          <p className="text-xs text-indigo-800/80">
            {hasProvider
              ? `Orders sent to an external provider will auto-complete after ${validMinutes} min if still pending/processing.`
              : `No external provider configured — orders will start as Processing and auto-complete ${validMinutes} min after placement.`}
          </p>
        </div>
      )}
    </div>
  );
};

export default AutoCompleteConfigCard;
