import type { SupabaseClient } from '@supabase/supabase-js';

export const pushKey: string|undefined = import.meta.env.VITE_VAPID_PUBLIC_KEY;

export async function configurePush(db: SupabaseClient, enable: boolean) {
  if (!pushKey || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error('Web Push indisponível neste navegador. No iPhone, abra o FoodLive instalado pela Tela de Início.');
  }
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('Aguarde a ativação do aplicativo instalado.');
  const subscription = await registration.pushManager.getSubscription();
  if (!enable) {
    if (!subscription) return;
    const {error} = await db.rpc('remover_push',{p_endpoint:subscription.endpoint});
    if (error) throw error;
    await subscription.unsubscribe();
    return;
  }
  if (await Notification.requestPermission() !== 'granted') throw new Error('Permita notificações nas configurações do navegador.');
  const padded=pushKey.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(pushKey.length/4)*4,'=');
  const applicationServerKey=Uint8Array.from(atob(padded),char=>char.charCodeAt(0));
  const current=subscription??await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  const {error}=await db.rpc('salvar_push',{p_subscription:current.toJSON()});
  if(error)throw error;
}
