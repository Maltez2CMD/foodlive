import { SlidingTabs } from './Motion';
import { useEffect, useState } from 'react';
import { Icon, ThemeButton } from './Design';
import { useTheme } from './useTheme';
import type { IconName } from './Design';
import CardFanCarousel from './components/ui/card-fan-carousel';
import type { CardItem } from './components/ui/card-fan-carousel';
import './presentation.css';

const stages: { label: string; icon: IconName; title: string; description: string; details: string[] }[] = [
  {label:'Salão',icon:'tables',title:'Abra a mesa e lance o pedido.',description:'O garçom seleciona a mesa, adiciona itens do cardápio e confere o pedido antes de enviar.',details:['Mesas e atendimentos ativos','Produtos, adicionais e observações']},
  {label:'Cozinha e bar',icon:'orders',title:'Cada setor vê sua fila.',description:'Os itens seguem para o setor configurado. Os perfis autorizados acompanham os pedidos novos, em preparo e prontos.',details:['Fila por setor de produção','Acompanhamento dos itens prontos']},
  {label:'Caixa',icon:'check',title:'Confira a conta e registre o recebimento.',description:'O caixa vê as comandas pendentes, confere o saldo e registra os pagamentos no turno.',details:['Comandas e saldo em aberto','Recebimentos e fechamento do turno']},
  {label:'Gestão',icon:'chart',title:'Acompanhe o serviço e as vendas.',description:'A administração acompanha a ocupação, consulta as vendas por período e mantém o cardápio e os acessos da equipe em dia.',details:['Painel da operação e vendas diárias','Cardápio e acesso por perfil']},
];

const plans = [
  {
    name:'Cardápio QR',
    description:'Para disponibilizar o cardápio nas mesas e facilitar a consulta pelo celular.',
    features:['Cardápio digital com categorias, produtos e preços','QR por mesa para acessar o cardápio','Atualização de produtos e disponibilidade pelo painel'],
  },
  {
    name:'FoodLive PDV',
    description:'Para acompanhar o atendimento, do primeiro pedido ao fechamento do caixa.',
    features:['Tudo do Cardápio QR','Comandas e pedidos pelo garçom ou pelo QR, com aprovação da equipe','Filas de cozinha e bar, com acompanhamento das entregas','Recebimentos, fechamento de caixa e relatórios de vendas'],
  },
];

const gallery: CardItem[] = [
  {title:'Mesas abertas',icon:'tables',rows:['Mesas abertas','Mesas livres']},
  {title:'Cardápio',icon:'menu',rows:['Buscar produto','Categorias','Adicionar ao carrinho']},
  {title:'Comanda',icon:'orders',rows:['Consumo','Pedidos','Pagamento']},
  {title:'Cozinha',icon:'board',rows:['Recebidos','Em preparo','Prontos']},
  {title:'Balcão',icon:'check',rows:['Pedidos prontos','Acompanhar entregas']},
  {title:'Caixa',icon:'chart',rows:['Fila de fechamento','Recebimentos','Comprovante']},
  {title:'Gestão',icon:'dashboard',rows:['Visão geral','Vendas diárias','Funcionários']},
].map(({title,icon,rows})=>({
  id:title,alt:title,
  content:<div className="presentation-preview"><Icon name={icon as IconName} size={20}/><strong>{title}</strong>
    <ul>{rows.map(row=><li key={row}>{row}</li>)}</ul>
  </div>,
}));

export default function Presentation({onLogin}:{onLogin?:()=>void}) {
  function enter(event:React.MouseEvent<HTMLAnchorElement>){
    if(!onLogin||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    onLogin();
  }
  const {theme,toggleTheme}=useTheme();
  const [selected,setSelected]=useState(0);
  const active=stages[selected];
  useEffect(()=>{
    document.title='FoodLive | Gestão de restaurantes, do salão ao caixa';
    document.querySelector('meta[name="description"]')?.setAttribute('content','Conheça o FoodLive. Gerencie mesas, pedidos, produção, comandas e caixa em um só lugar.');
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  },[]);
  return <div className="foodlive-presentation">
    <a className="skip-link" href="#apresentacao">Pular para o conteúdo</a>
    <header className="presentation-header">
      <a className="presentation-brand" href="/"><img src="/foodlive-mark.svg" alt="" width="36" height="36"/>FoodLive</a>
      <nav aria-label="Apresentação"><a href="#fluxo">Como funciona</a><a href="#planos">Planos</a><ThemeButton theme={theme} toggle={toggleTheme}/><a className="presentation-login" href="/entrar?login=1" onClick={enter}>Entrar</a></nav>
    </header>
    <main id="apresentacao" tabIndex={-1}>
      <section className="presentation-hero" aria-labelledby="presentation-title">
        <div className="presentation-inner">
          <div className="presentation-copy"><p className="presentation-kicker">Gestão para restaurantes</p>
          <div className="presentation-intro"><h1 id="presentation-title">Do salão<br/>ao caixa<span>.</span></h1>
            <div><p>Organize mesas, pedidos e comandas. Acompanhe o preparo e feche o caixa com a operação em um só lugar.</p>
              <div className="presentation-actions"><a href="/entrar?login=1" onClick={enter}>Acessar o sistema <Icon name="chevron"/></a><a href="#planos">Conhecer os planos</a></div>
            </div>
          </div>
          </div>
          <img className="presentation-dish" src="/login-carousel/6.jpg" alt="Massa ao pesto com tomates" width="420" height="560"/>
        </div>
      </section>
      <section className="presentation-gallery" aria-labelledby="presentation-gallery-title"><div className="presentation-inner">
        <div className="presentation-gallery-heading"><h2 id="presentation-gallery-title">A operação em sete áreas</h2><p>Use as setas para explorar os módulos.</p></div>
        <div className="presentation-scroll-frame"><CardFanCarousel cards={gallery} label="Prévia dos módulos do FoodLive"/></div>
      </div></section>
      <section id="fluxo" className="presentation-flow" aria-labelledby="presentation-flow-title">
        <div className="presentation-inner">
          <h2 id="presentation-flow-title">O mesmo pedido, do início ao fim.</h2>
          <p>Quando o salão, a produção e o caixa trabalham em telas diferentes, todos precisam acompanhar o mesmo atendimento.</p>
          <div className="presentation-demo">
            <SlidingTabs as="div" className="presentation-stages" label="Etapas da operação">
              {stages.map((stage,index)=><button key={stage.label} type="button" aria-pressed={index===selected} aria-controls="presentation-stage" onClick={()=>setSelected(index)}><Icon name={stage.icon}/>{stage.label}<Icon name="chevron" size={16}/></button>)}
            </SlidingTabs>
            <div id="presentation-stage" className="presentation-stage" aria-live="polite">
              <div key={selected} className="stage-copy"><h3>{active.title}</h3><p>{active.description}</p>
              <ul>{active.details.map(detail=><li key={detail}><Icon name="check" size={16}/>{detail}</li>)}</ul></div>
            </div>
          </div>
        </div>
      </section>
      <section id="planos" className="presentation-plans" aria-labelledby="presentation-plans-title">
        <div className="presentation-inner">
          <h2 id="presentation-plans-title">Planos e preços</h2>
          <div className="presentation-plan-grid">{plans.map(plan=><article key={plan.name} className="presentation-plan">
            <h3>{plan.name}</h3>
            <p>{plan.description}</p>
            <p className="presentation-price">Mensalidade <strong>Sob consulta</strong></p>
            <ul>{plan.features.map(feature=><li key={feature}><Icon name="check" size={16}/><span>{feature}</span></li>)}</ul>
          </article>)}</div>
        </div>
      </section>
      <section className="presentation-close"><div className="presentation-inner"><h2>Já tem acesso?</h2><a href="/entrar?login=1" onClick={enter}>Entrar no FoodLive <Icon name="chevron"/></a></div></section>
    </main>
    <footer><strong>FoodLive</strong><a href="/termos">Termos de uso</a><a href="/privacidade">Privacidade</a></footer>
  </div>;
}
