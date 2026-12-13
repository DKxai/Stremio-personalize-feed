// This check is separate from resolving streams. Only the selected provider's
// account endpoint sees its token. Never forward a redirect or a provider body.
const endpoints = {
  realdebrid: 'https://api.real-debrid.com/rest/1.0/user',
  torbox: 'https://api.torbox.app/v1/api/user/me?settings=false',
} as const;

export async function checkDebridAccount(
  service: keyof typeof endpoints,
  raw: string,
  request = fetch
) {
  const key = raw.trim();
  if (
    !Object.hasOwn(endpoints, service) ||
    !/^[!-~]{8,512}$/.test(key) ||
    key.includes('://')
  )
    return 'format';
  try {
    const response = await request(endpoints[service], {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      signal: AbortSignal.timeout(6500),
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) return 'invalid';
      if (response.status === 403) return 'denied';
      if (response.status === 429) return 'limited';
      return 'unavailable';
    }
    const result = (await response.json()) as {
      type?: string;
      premium?: number;
      success?: boolean;
      data?: { plan?: number };
    };
    if (service === 'realdebrid') {
      if (result?.type === 'free' || result?.premium === 0) return 'free';
      return result?.type === 'premium' ? 'premium' : 'unavailable';
    }
    if (result?.success !== true || !Number.isInteger(result?.data?.plan))
      return 'unavailable';
    return result.data?.plan === 0 ? 'free' : 'premium';
  } catch {
    return 'unavailable';
  }
}
