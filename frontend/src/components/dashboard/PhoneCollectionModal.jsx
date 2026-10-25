import React, { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Phone, LogOut, Loader2 } from 'lucide-react';

/**
 * PhoneCollectionModal
 *
 * Shown to users (such as Google OAuth signups) who don't have a phone number.
 * Collects and persists the phone before granting full access to dashboard actions.
 *
 * Props:
 *   user        — current profile object
 *   onComplete  — callback with updated profile
 *   onLogout    — callback to log out if user chooses to cancel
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
      setError('WhatsApp number is required.');
      return false;
    }
    if (phone.length !== 10) {
      setError('Please enter a valid 10-digit WhatsApp number (e.g. 0559272762).');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    try {
      // 1. Check uniqueness first to show friendly error before DB trigger
      const { data: existing, error: checkErr } = await supabase
        .from('profiles')
        .select('id')
        .eq('phone_number', phone)
        .neq('id', user.id)
        .maybeSingle();

      if (checkErr && checkErr.code !== 'PGRST116') {
        console.warn('[PhoneCollect] Check query error:', checkErr);
      }

      if (existing) {
        setError('This WhatsApp number is already registered to another account.');
        setLoading(false);
        return;
      }

      // 2. Update profile
      const { data: updated, error: updateErr } = await supabase
        .from('profiles')
        .update({ phone_number: phone })
        .eq('id', user.id)
        .select('*')
        .maybeSingle();

      if (updateErr) throw updateErr;

      // 3. Update Supabase auth user metadata as well
      await supabase.auth.updateUser({
        data: { phone_number: phone },
      }).catch(() => {});

      const finalProfile = updated || { ...user, phone_number: phone };

      try {
        sessionStorage.setItem('boostup_cached_user_profile', JSON.stringify(finalProfile));
      } catch {}

      toast.success('WhatsApp number saved! Welcome to BoostUp GH 🎉');
      if (onComplete) {
        await onComplete(finalProfile);
      }
    } catch (err) {
      console.error('[PhoneCollect] Error saving phone:', err);
      const msg = err.message || 'Failed to save phone number. Please try again.';
      setError(msg.includes('already registered') ? 'This phone number is already registered to another account.' : msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-slideUp">
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-purple-600 px-6 pt-8 pb-6 text-white text-center">
          <div className="mx-auto w-14 h-14 rounded-full bg-white/20 flex items-center justify-center mb-4 shadow-inner">
            <Phone className="w-7 h-7 text-white" />
          </div>
          <h2 className="text-xl font-bold">One Quick Step</h2>
          <p className="text-indigo-100 text-sm mt-1">
            Add your WhatsApp number to activate your account.
          </p>
        </div>

        {/* Body */}
        <div className="px-6 py-6">
          <div className="mb-5 p-3.5 bg-indigo-50 rounded-xl border border-indigo-100 text-xs text-indigo-900 leading-relaxed">
            We use your WhatsApp number to send instant order updates and payment receipts. It remains strictly private.
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="phone_collect"
                className="block text-sm font-medium text-gray-700 mb-1.5"
              >
                WhatsApp Number <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm select-none">
                  🇬🇭
                </span>
                <input
                  id="phone_collect"
                  type="tel"
                  inputMode="numeric"
                  placeholder="0559272762"
                  value={phone}
                  onChange={handlePhoneChange}
                  disabled={loading}
                  autoFocus
                  className={`w-full h-11 pl-10 pr-4 rounded-lg border text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                    error
                      ? 'border-red-400 focus:ring-red-400'
                      : 'border-gray-300'
                  }`}
                />
              </div>
              {error ? (
                <p className="mt-1.5 text-xs text-red-600 font-medium">{error}</p>
              ) : (
                <p className="mt-1.5 text-xs text-gray-500">
                  Must be exactly 10 digits (e.g. 055 927 2762).
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || phone.length !== 10}
              className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium rounded-lg text-sm transition-colors duration-200 flex items-center justify-center gap-2 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                'Save & Continue to Dashboard'
              )}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
            <span className="truncate max-w-[200px]" title={user?.email}>
              {user?.email}
            </span>
            {onLogout && (
              <button
                type="button"
                onClick={() => onLogout(true)}
                className="inline-flex items-center gap-1 text-gray-500 hover:text-gray-800 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log out</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PhoneCollectionModal;
