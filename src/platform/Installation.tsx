import { useState } from 'react';
import type { Restaurant } from '../Management';
import { ThermalReceipt } from '../ThermalReceipt';

export function PlatformInstallation({ restaurants }: { restaurants: Restaurant[] }) {
  const [restaurantId,setRestaurantId]=useState('');
  const [address,setAddress]=useState('');
  const [link,setLink]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const restaurant=restaurants.find(item=>item.id===restaurantId&&item.ativo);
  return <div className="admin-suite">
    <div className="page-title"><div><h1>Instalação de clientes</h1><p>Prepare o PC do caixa, o acesso da equipe e a impressão térmica por restaurante.</p></div></div>
    <section className="report-card platform-form"><h2>Acesso da equipe</h2>
      <form onSubmit={event=>{
        event.preventDefault();setError('');setMessage('');setLink('');
        try {
          const origin=new URL(address.trim());
          if(!restaurant||origin.protocol!=='https:'||origin.username||origin.password||origin.hostname==='localhost'||origin.hostname==='127.0.0.1')throw new Error();
          setLink(new URL('/r/'+restaurant.slug,origin.origin).href);
        } catch { setError('Selecione um restaurante e informe o endereço HTTPS acessível no celular.'); }
      }}>
        <label>Restaurante<select value={restaurantId} onChange={event=>{setRestaurantId(event.target.value);setLink('');}} required><option value="">Selecione</option>{restaurants.filter(item=>item.ativo).map(item=><option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
        <label>Endereço HTTPS do cliente<input type="url" placeholder="https://caixa.restaurante.exemplo.com:4443" value={address} onChange={event=>{setAddress(event.target.value);setLink('');}} required/></label>
        <button>Montar link da equipe</button>
      </form>
      {error&&<p className="notice" role="alert">{error}</p>}
      {link&&<div><a href={link} target="_blank" rel="noreferrer">Abrir login da equipe</a> <button type="button" className="ghost" onClick={()=>void navigator.clipboard.writeText(link).then(()=>setMessage('Link copiado.')).catch(()=>setMessage(link))}>Copiar link</button><p role="status">{message||link}</p></div>}
      <p>O proprietário cria as contas no próprio restaurante. Abra o link em um celular no Wi-Fi do cliente para conferir o acesso.</p>
    </section>
    <section className="report-card"><h2>Teste da impressora no PC do caixa</h2>
      <p>Instale a térmica no Windows e selecione a impressora na janela de impressão. Ajuste a largura do papel também no driver.</p>
      <ThermalReceipt><h3>FoodLive · teste de instalação</h3><p>DOCUMENTO NÃO FISCAL</p><hr/><p>Confirme a largura do papel, as margens e a legibilidade.</p></ThermalReceipt>
    </section>
    <section className="report-card"><h2>Emissão de NFC-e</h2><p>O proprietário pode registrar a UF e o emissor em Configurações. A emissão e a impressão do DANFE dependem de uma integração fiscal ativa para o estabelecimento.</p></section>
  </div>;
}
