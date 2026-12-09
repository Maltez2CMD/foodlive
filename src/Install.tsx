import { useEffect, useState } from 'react';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{outcome:string}> };

export function Install() {
  const [prompt,setPrompt]=useState<InstallEvent|null>(null);
  const [worker,setWorker]=useState<ServiceWorker|null>(null);
  const [installed,setInstalled]=useState(matchMedia('(display-mode: standalone)').matches);
  useEffect(()=>{
    const onPrompt=(event:Event)=>{event.preventDefault();setPrompt(event as InstallEvent);};
    const onInstall=()=>setInstalled(true);
    const onUpdate=()=>location.reload();
    window.addEventListener('beforeinstallprompt',onPrompt);
    window.addEventListener('appinstalled',onInstall);
    if(import.meta.env.PROD&&'serviceWorker' in navigator){
      void navigator.serviceWorker.register('/sw.js').then(reg=>{
        setWorker(reg.waiting);
        reg.addEventListener('updatefound',()=>{
          const next=reg.installing;
          next?.addEventListener('statechange',()=>{if(next.state==='installed'&&navigator.serviceWorker.controller)setWorker(reg.waiting);});
        });
      }).catch(error=>console.error('Falha ao registrar o FoodLive para instalação.',error));
    }
    return ()=>{
      window.removeEventListener('beforeinstallprompt',onPrompt);
      window.removeEventListener('appinstalled',onInstall);
      navigator.serviceWorker?.removeEventListener('controllerchange',onUpdate);
    };
  },[]);
  return <aside className="install">
    {worker&&<button onClick={()=>{
      navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
      worker.postMessage('ATUALIZAR');
    }}>Atualizar aplicativo</button>}
    {!installed&&<details><summary>Instalar FoodLive</summary>
      {prompt&&<button onClick={()=>void prompt.prompt().then(()=>prompt.userChoice).then(()=>setPrompt(null))}>Instalar aplicativo</button>}
      <p>No iPhone, abra no Safari e use Compartilhar → Adicionar à Tela de Início. Abra o app instalado para habilitar notificações em segundo plano em versões compatíveis.</p>
      <p>No Android ou computador, escolha Instalar aplicativo no menu do navegador quando a opção estiver disponível.</p>
    </details>}
  </aside>;
}
