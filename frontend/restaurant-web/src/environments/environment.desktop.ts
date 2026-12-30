function resolveDesktopLanBase(fallback: string, ws = false): string {
  if (typeof window === 'undefined') return fallback;
  const { protocol, hostname, port, host } = window.location;
  if (
    !protocol.startsWith('http') ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === 'tauri.localhost'
  ) {
    return fallback;
  }
  if (port === '4200') {
    return ws ? `ws://${hostname}:3000/ws/orders` : `http://${hostname}:3000/api/v1`;
  }
  return ws ? `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}/ws/orders` : '/api/v1';
}

export const environment = {
  production: true,
  get apiBaseUrl(): string {
    return resolveDesktopLanBase('http://127.0.0.1:3000/api/v1', false);
  },
  supabaseUrl: 'https://umpwjosivlpknjskpzdl.supabase.co',
  supabaseAnonKey: 'sb_publishable_TdK7jGjgRUVAlz5-67Cvwg_IiOD09NB',
  useMockRepositories: false,
  isDesktop: true,
  customerMenuUrl: '',
  get wsOrdersUrl(): string {
    return resolveDesktopLanBase('ws://127.0.0.1:3000/ws/orders', true);
  },
};
