const POST_AUTH_REDIRECT_KEY = 'boostup_post_auth_redirect';

/**
 * Validates that a redirect path is a safe relative in-app path.
 * Rejects protocol-relative URLs (//evil.com), absolute URLs, and /auth loops.
 */
export const isSafeRedirectPath = (path) => {
  if (typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.startsWith('/auth')) return false;
  return true;
};

export const getServiceBuyPath = (serviceId) => {
  if (!serviceId) return '/dashboard';
  return `/buy/${encodeURIComponent(String(serviceId))}`;
};

export const getPackageBuyPath = (packageId) => {
  if (!packageId) return '/dashboard';
  return `/buy/package/${encodeURIComponent(String(packageId))}`;
};

export const getServiceBuyUrl = (serviceId) => {
  const path = getServiceBuyPath(serviceId);
  if (typeof window === 'undefined' || !window.location?.origin) return path;
  return `${window.location.origin}${path}`;
};

export const getPackageBuyUrl = (packageId) => {
  const path = getPackageBuyPath(packageId);
  if (typeof window === 'undefined' || !window.location?.origin) return path;
  return `${window.location.origin}${path}`;
};

export const savePostAuthRedirect = (path) => {
  if (!isSafeRedirectPath(path)) return false;
  try {
    sessionStorage.setItem(POST_AUTH_REDIRECT_KEY, path.trim());
    return true;
  } catch {
    return false;
  }
};

export const peekPostAuthRedirect = () => {
  try {
    const saved = sessionStorage.getItem(POST_AUTH_REDIRECT_KEY);
    return isSafeRedirectPath(saved) ? saved : null;
  } catch {
    return null;
  }
};

export const consumePostAuthRedirect = () => {
  try {
    const saved = sessionStorage.getItem(POST_AUTH_REDIRECT_KEY);
    sessionStorage.removeItem(POST_AUTH_REDIRECT_KEY);
    return isSafeRedirectPath(saved) ? saved : null;
  } catch {
    return null;
  }
};

export const copyToClipboard = async (text) => {
  if (!text) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return Boolean(ok);
  } catch {
    return false;
  }
};
