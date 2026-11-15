import React, { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { isJwtAuthError } from '@/lib/sessionExpiry';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * PhoneCollectionModal
 *
 * Prompts Google OAuth users to provide their WhatsApp number on first login.
 * Kept consistent with the clean, neutral auth form design.
 */
const PhoneCollectionModal = ({ user, onComplete, onLogout }) => {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handlePhoneChange = (e) => {
    const cleaned = e.target.value.replace(/\D/g, '').slice(0, 10);
    setPhone(cleaned);
    if (error) setError('');
  };

  const validate = () => {
    if (!phone) {
      setError('WhatsApp number is required');
      return false;
    }
    if (phone.length !== 10) {
      setError('WhatsApp number must be exactly 10 digits');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    try {
      // Check for phone number uniqueness
      const { data: existing, error: checkErr } = await supabase
        .from('profiles')
        .select('id')
        .eq('phone_number', phone)
        .neq('id', user.id)
        .maybeSingle();

      if (checkErr && checkErr.code !== 'PGRST116') {
        if (isJwtAuthError(checkErr)) {
          throw checkErr;
        }
        console.warn('[PhoneCollect] Check query warning:', checkErr);
      }

      if (existing) {
        setError('This WhatsApp number is already registered to another account');
        setLoading(false);
        return;
      }

      // Update profile (explicit column list avoids restricted api_key columns)
      const { data: updated, error: updateErr } = await supabase
        .from('profiles')
        .update({ phone_number: phone })
        .eq('id', user.id)
        .select('id, name, email, role, balance, phone_number, referral_code, created_at, updated_at')
        .maybeSingle();

      if (updateErr) throw updateErr;

      // Sync Supabase auth user metadata
      await supabase.auth.updateUser({
        data: { phone_number: phone },
      }).catch(() => {});

      const finalProfile = updated || { ...user, phone_number: phone };

      try {
        sessionStorage.setItem('boostup_cached_user_profile', JSON.stringify(finalProfile));
      } catch {}

      toast.success('WhatsApp number saved successfully');
      if (onComplete) {
        await onComplete(finalProfile);
      }
    } catch (err) {
      console.error('[PhoneCollect] Update error:', err);
      const msg = err.message || 'Failed to save phone number. Please try again.';
      if (isJwtAuthError(err)) {
        setError('Your session has expired. Please sign out and sign in again.');
      } else {
        setError(msg.includes('already registered') ? 'This WhatsApp number is already registered to another account' : msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-lg p-6 sm:p-8 shadow-md">
        {/* Logo & Heading */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center mb-2">
            <img
              src="/download.png"
              alt="BoostUp GH"
              className="h-8 max-w-full"
            />
          </div>
          <h2 className="text-lg font-semibold text-gray-900">
            Add WhatsApp Number
          </h2>
          <p className="text-sm text-gray-600 mt-1">
            Please enter your WhatsApp number to complete your registration and receive order notifications.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="phone_number" className="text-sm font-medium text-gray-700 mb-2 block">
              WhatsApp Number
            </Label>
            <Input
              id="phone_number"
              type="tel"
              inputMode="numeric"
              placeholder="e.g. 0559272762"
              value={phone}
              onChange={handlePhoneChange}
              disabled={loading}
              autoFocus
              className={`w-full h-11 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 ${
                error
                  ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                  : 'border-gray-300'
              }`}
            />
            {error ? (
              <p className="mt-1 text-sm text-red-600">{error}</p>
            ) : (
              <p className="mt-1 text-xs text-gray-500">Compulsory. Must be exactly 10 digits.</p>
            )}
          </div>

          <Button
            type="submit"
            disabled={loading || phone.length !== 10}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-200"
          >
            {loading ? (
              <div className="flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </div>
            ) : (
              'Save and Continue'
            )}
          </Button>
        </form>

        {/* Footer */}
        <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
          <span className="truncate max-w-[220px]" title={user?.email}>
            {user?.email}
          </span>
          {onLogout && (
            <button
              type="button"
              onClick={() => onLogout(true)}
              className="text-gray-500 hover:text-gray-900 underline font-medium transition-colors"
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default PhoneCollectionModal;
