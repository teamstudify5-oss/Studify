export type PasswordResetRedirectResolution =
  | {
      ok: true;
      redirectTo: string;
      environment: 'production' | 'dev_preview';
    }
  | {
      ok: false;
      error: string;
    };

export interface UrlRecoveryState {
  isResetRoute: boolean;
  hasRecoveryToken: boolean;
  errorCode: string | null;
  errorDescription: string | null;
}

export function isLocalDevHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]';
}

export function isTemporaryPreviewHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return false;
  // Ephemeral AI Studio Cloud Run preview hosts and similar preview domains
  return /^ais-(dev|pre)-[a-z0-9-]+\./i.test(normalized);
}

export function validateProductionSiteOrigin(
  rawUrl?: string | null
): { ok: true; origin: string } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error:
        'Password reset is not configured for production. Please set VITE_PUBLIC_SITE_URL to your live HTTPS application domain.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error:
        'Invalid production site URL configuration (VITE_PUBLIC_SITE_URL). Expected a valid HTTPS origin such as https://studify.example.com.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error:
        'Production password reset requires an HTTPS VITE_PUBLIC_SITE_URL origin.',
    };
  }

  if (isLocalDevHostname(parsed.hostname) || isTemporaryPreviewHostname(parsed.hostname)) {
    return {
      ok: false,
      error:
        'Temporary preview or localhost hostnames cannot be used as VITE_PUBLIC_SITE_URL in production.',
    };
  }

  return {
    ok: true,
    origin: parsed.origin,
  };
}

export function resolvePasswordResetRedirectUrl(options?: {
  isDevBuild?: boolean;
  hostname?: string;
  origin?: string;
  publicSiteUrl?: string | null;
  previewSiteUrl?: string | null;
}): PasswordResetRedirectResolution {
  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env
      : {};

  const isDevBuild =
    options?.isDevBuild !== undefined ? options.isDevBuild : Boolean(metaEnv.DEV);

  const runtimeHostname =
    options?.hostname !== undefined
      ? options.hostname
      : typeof window !== 'undefined'
        ? window.location.hostname
        : '';

  const runtimeOrigin =
    options?.origin !== undefined
      ? options.origin
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';

  const publicSiteUrl =
    options?.publicSiteUrl !== undefined
      ? options.publicSiteUrl
      : metaEnv.VITE_PUBLIC_SITE_URL;

  const previewSiteUrl =
    options?.previewSiteUrl !== undefined
      ? options.previewSiteUrl
      : metaEnv.VITE_PREVIEW_SITE_URL;

  const inDevOrPreviewContext =
    isDevBuild ||
    isLocalDevHostname(runtimeHostname) ||
    isTemporaryPreviewHostname(runtimeHostname);

  if (!inDevOrPreviewContext) {
    const validated = validateProductionSiteOrigin(publicSiteUrl);
    if (!validated.ok) {
      return validated;
    }
    return {
      ok: true,
      redirectTo: `${validated.origin}/reset-password`,
      environment: 'production',
    };
  }

  // Separate dev/preview resolution path (never treated as production configuration)
  const previewTrimmed = (previewSiteUrl || '').trim();
  if (previewTrimmed) {
    try {
      const parsedPreview = new URL(previewTrimmed);
      if (parsedPreview.protocol === 'http:' || parsedPreview.protocol === 'https:') {
        return {
          ok: true,
          redirectTo: `${parsedPreview.origin}/reset-password`,
          environment: 'dev_preview',
        };
      }
    } catch {
      return {
        ok: false,
        error: 'Invalid VITE_PREVIEW_SITE_URL configured for preview password reset.',
      };
    }
  }

  if (runtimeOrigin && /^https?:\/\//i.test(runtimeOrigin)) {
    return {
      ok: true,
      redirectTo: `${runtimeOrigin.replace(/\/+$/, '')}/reset-password`,
      environment: 'dev_preview',
    };
  }

  return {
    ok: false,
    error: 'Unable to determine a valid preview or local redirect URL for password reset.',
  };
}

export function inspectRecoveryUrlState(
  pathname: string,
  search: string,
  hash: string
): UrlRecoveryState {
  const cleanPath = (pathname || '').replace(/\/+$/, '').toLowerCase();
  const isResetRoute = cleanPath === '/reset-password';

  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashRaw = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashParams = new URLSearchParams(hashRaw);

  const typeParam = (hashParams.get('type') || searchParams.get('type') || '').toLowerCase();
  const hasRecoveryToken =
    typeParam === 'recovery' ||
    Boolean(hashParams.get('access_token') && typeParam === 'recovery') ||
    Boolean(searchParams.get('code') && isResetRoute);

  const errorCode =
    hashParams.get('error_code') ||
    searchParams.get('error_code') ||
    hashParams.get('error') ||
    searchParams.get('error') ||
    null;

  const rawDesc =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    null;

  const errorDescription = rawDesc
    ? decodeURIComponent(rawDesc.replace(/\+/g, ' '))
    : null;

  return {
    isResetRoute,
    hasRecoveryToken,
    errorCode,
    errorDescription,
  };
}
