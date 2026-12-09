import type { SupabaseClient } from '@supabase/supabase-js';

type Source = string | { table: string; filter: string };
let subscriptionId = 0;

export function watchChanges(
  db: SupabaseClient,
  scope: string,
  sources: readonly Source[],
  refresh: () => Promise<void>,
  onError: (error: unknown) => void,
  verifyPeriodically = false,
) {
  let stopped = false;
  let connected = false;
  let running = false;
  let pending = false;
  let timer: ReturnType<typeof setTimeout>;

  async function run() {
    if (stopped || !navigator.onLine) return;
    if (running) { pending = true; return; }
    running = true;
    try {
      await refresh();
    } catch (error) {
      if (!stopped) onError(error);
    } finally {
      running = false;
      if (pending) { pending = false; schedule(); }
    }
  }

  function schedule() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => void run(), 180);
  }

  const channel = db.channel(`foodlive-refresh-${++subscriptionId}`);
  for (const source of sources) {
    const { table, filter } = typeof source === 'string'
      ? { table: source, filter: `restaurante_id=eq.${scope}` } : source;
    channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, schedule);
  }
  channel.subscribe(status => {
    if (stopped) return;
    connected = status === 'SUBSCRIBED';
    if (connected) schedule();
  });
  const visible = () => { if (!document.hidden) schedule(); };
  const fallback = setInterval(() => {
    if (verifyPeriodically || !connected) visible();
  }, 60000);
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', visible);
  void run();

  return () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearInterval(fallback);
    window.removeEventListener('online', schedule);
    document.removeEventListener('visibilitychange', visible);
    void db.removeChannel(channel);
  };
}
