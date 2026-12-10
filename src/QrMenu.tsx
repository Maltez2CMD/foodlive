import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BottomSheet } from './BottomSheet';
import { call, currency, errorMessage, newOperationId } from './Comandas';
import { focusForm } from './formFocus';
import { Icon, ThemeButton } from './Design';
import { useTheme } from './useTheme';
import './qr.css';

type Option={id:string;nome:string;preco:number};
type Product=Option&{categoria_id:string;descricao:string|null;foto:string|null;grupos:{
  id:string;nome:string;minimo:number;maximo:number;obrigatorio:boolean;opcoes:Option[];
}[]};
type Mesa={restaurante:string;mesa:string;plano:'PDV'|'CARDAPIO_QR';sessao:string|null};
type Catalog=Mesa&{categorias:{id:string;nome:string}[];produtos:Product[]};
type Line={id:string;produto_id:string;nome:string;preco:number;quantidade:number;observacoes:string;adicionais:Option[]};
type Attempt={id:string;sessao:string;itens:Line[]};
type Status={id:string;situacao:'PENDENTE'|'ACEITA'|'RECUSADA'|'EXPIRADA';criado_em:string};
const labels={PENDENTE:'Aguardando o garçom',ACEITA:'Confirmado pela equipe',RECUSADA:'Recusado pela equipe',EXPIRADA:'Atendimento encerrado'};
const normalize=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const amount=(line:Line)=>line.quantidade*(Number(line.preco)+line.adicionais.reduce((sum,o)=>sum+Number(o.preco),0));

export default function QrMenu({db,token}:{db:SupabaseClient;token:string}) {
  const {theme,toggleTheme}=useTheme();
  const storageKey='foodlive-qr-'+token;
  const [client]=useState(()=>{
    try {
      const saved=localStorage.getItem(storageKey);
      if(saved&&/^[a-f0-9-]{36}$/i.test(saved))return saved;
      const id=newOperationId();localStorage.setItem(storageKey,id);return id;
    }catch{return newOperationId();}
  });
  const [attempt,setAttempt]=useState<Attempt|null>(()=>{
    try{return JSON.parse(sessionStorage.getItem(storageKey)??'null') as Attempt|null;}
    catch{return null;}
  });
  const [menu,setMenu]=useState<Catalog|null>();
  const [mesa,setMesa]=useState<Mesa|null>();
  const [photos,setPhotos]=useState<Record<string,string>>({});
  const [statuses,setStatuses]=useState<Status[]>([]);
  const [category,setCategory]=useState('');
  const [search,setSearch]=useState('');
  const [layout,setLayout]=useState<'cards'|'list'>('cards');
  const [cart,setCart]=useState<Line[]>(attempt?.itens??[]);
  const [product,setProduct]=useState<Product>();
  const [editing,setEditing]=useState<Line>();
  const [review,setReview]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [formError,setFormError]=useState('');
  const [reviewPrices,setReviewPrices]=useState(false);
  const [failed,setFailed]=useState(false);
  const working=useRef(false);
  const cartSession=useRef<string|null>(attempt?.sessao??null);

  async function load(){
    const data=await call(db,'qr_cardapio',{p_token:token}) as Catalog|null;
    setMenu(data);setMesa(data);setFailed(false);
  }
  async function update(){
    const [state,history]=await Promise.all([
      call(db,'qr_mesa_estado',{p_token:token}),call(db,'qr_status',{p_token:token,p_cliente:client}),
    ]);
    setMesa(state as Mesa|null);setStatuses(history as Status[]);
  }
  useEffect(()=>{
    void load().catch(failure=>{setMessage(errorMessage(failure));setFailed(true);});
    const refresh=()=>{if(document.visibilityState==='visible'&&navigator.onLine)void update().catch(()=>{});};
    refresh();
    const timer=window.setInterval(refresh,7000);
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[db,token,client]);
  useEffect(()=>{
    if(!menu)return;
    let current=true;
    const paths=[...new Set(menu.produtos.flatMap(p=>p.foto?[p.foto]:[]))];
    if(paths.length)void db.storage.from('cardapio').createSignedUrls(paths,3600).then(({data})=>{
      if(current)setPhotos(Object.fromEntries((data??[]).flatMap(p=>p.path&&p.signedUrl?[[p.path,p.signedUrl]]:[])));
    });
    return ()=>{current=false;};
  },[db,menu]);
  const session=mesa?.sessao??null;
  const canOrder=!!session&&mesa?.plano==='PDV';
  const editable=canOrder&&!attempt&&(!cart.length||cartSession.current===session);
  const count=cart.reduce((sum,item)=>sum+item.quantidade,0);
  const total=cart.reduce((sum,item)=>sum+amount(item),0);
  const visibleProducts=menu?.produtos.filter(p=>(!category||p.categoria_id===category)&&normalize(p.nome).includes(normalize(search.trim())))??[];
  function saveAttempt(next:Attempt|null){
    setAttempt(next);
    try{if(next)sessionStorage.setItem(storageKey,JSON.stringify(next));else sessionStorage.removeItem(storageKey);}
    catch{/* O identificador continua disponível enquanto a página estiver aberta. */}
  }
  function run(task:()=>Promise<void>){
    if(working.current)return;
    working.current=true;setBusy(true);setMessage('');
    void task().catch(failure=>setMessage(errorMessage(failure))).finally(()=>{working.current=false;setBusy(false);});
  }
  function choose(next:Product,line?:Line){
    setProduct(next);setEditing(line);setFormError('');
  }
  function add(next:Product){
    if(!editable||!session)return;
    if(next.grupos.length){choose(next);return;}
    cartSession.current=session;
    setCart(previous=>{
      const existing=previous.find(item=>item.produto_id===next.id&&item.preco===next.preco&&!item.observacoes&&!item.adicionais.length&&item.quantidade<99);
      return existing?previous.map(item=>item.id===existing.id?{...item,quantidade:item.quantidade+1}:item):[
        ...previous,{id:newOperationId(),produto_id:next.id,nome:next.nome,preco:next.preco,quantidade:1,observacoes:'',adicionais:[]},
      ];
    });
  }
  function remove(id:string){
    setCart(previous=>{
      const line=[...previous].reverse().find(item=>item.produto_id===id);
      if(!line)return previous;
      return line.quantidade===1?previous.filter(item=>item.id!==line.id):previous.map(item=>item.id===line.id?{...item,quantidade:item.quantidade-1}:item);
    });
  }
  function saveLine(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!product||!editable||!session)return;
    const fields=new FormData(event.currentTarget);
    const selected=fields.getAll('adicional');
    const options:Option[]=[];
    for(const group of product.grupos){
      const chosen=group.opcoes.filter(option=>selected.includes(option.id));
      if(chosen.length>group.maximo||((group.obrigatorio||chosen.length>0)&&chosen.length<group.minimo)){
        setFormError('Confira as escolhas de '+group.nome+'.');return;
      }
      options.push(...chosen);
    }
    const line={id:editing?.id??newOperationId(),produto_id:product.id,nome:product.nome,preco:product.preco,
      quantidade:Number(fields.get('quantidade')),observacoes:String(fields.get('observacoes')??'').trim(),adicionais:options};
    cartSession.current=session;
    setCart(previous=>editing?previous.map(item=>item.id===editing.id?line:item):[...previous,line]);
    setProduct(undefined);
  }
  function send(){
    if(!attempt&&(!editable||!cart.length||!session))return;
    const next=attempt??{id:newOperationId(),sessao:session!,itens:cart};
    run(async()=>{
      saveAttempt(next);
      const {error}=await db.rpc('qr_enviar',{
          p_token:token,p_sessao:next.sessao,p_cliente:client,p_id:next.id,
          p_itens:next.itens.map(({produto_id,preco,quantidade,observacoes,adicionais})=>({
            produto_id,preco,quantidade,observacoes,adicionais:adicionais.map(({id,preco})=>({id,preco})),
          })),
      });
      if(error){
        if(error.code==='P0001'){
          saveAttempt(null);
          if(/Preço atualizado|Produto indisponível|Adicional indisponível|Confira as escolhas/.test(error.message)){
            setReviewPrices(true);await load();
          }
        }
        throw error;
      }
      saveAttempt(null);setCart([]);setReview(false);setReviewPrices(false);
      setMessage('Solicitação enviada. Aguarde a confirmação do garçom.');
      void update().catch(()=>{});
    });
  }
  return <main className="qr-menu"><div className="operation order-composing"><div className="order-entry">
    {failed?<><p role="alert">{message}</p><button type="button" onClick={()=>run(load)}>Tentar novamente</button></>:
      menu===undefined?<p role="status">Carregando cardápio…</p>:
      !menu||mesa===null?<h1>Cardápio indisponível</h1>:<>
        <header className="order-entry-header qr-restaurant-header"><div className="qr-restaurant-title"><h1>{menu.restaurante}</h1><span className="qr-restaurant-table"><Icon name="tables" size={15}/>{menu.mesa}</span></div>
          <ThemeButton theme={theme} toggle={toggleTheme}/>
        </header>
        {mesa?.plano==='PDV'&&<div className="qr-service-status">
          <p>{canOrder?'Monte seu pedido. A equipe confirma antes de enviar à cozinha.':'Para fazer seu pedido, chame o garçom. Ele pode verificar o atendimento da mesa.'}</p>
          {mesa?.plano==='PDV'&&<button type="button" className="ghost" disabled={busy} onClick={()=>run(async()=>{
            const called=await call(db,'qr_chamar',{p_token:token});setMessage(called?'Garçom chamado.':'A mesa já chamou o garçom.');
          })}><Icon name="bell" size={17}/>Chamar garçom</button>}
        </div>}
        {message&&!review&&<p role="status" className="notice">{message}</p>}
        <div className="order-entry-tools">
          <label className="order-entry-search"><Icon name="search"/><input type="search" aria-label="Buscar produto" placeholder="Buscar produto" value={search} onChange={event=>setSearch(event.target.value)}/></label>
          <div className="order-entry-layout" role="group" aria-label="Visualização do cardápio">
            <button type="button" className="ghost icon-button" aria-label="Cartões" aria-pressed={layout==='cards'} onClick={()=>setLayout('cards')}><Icon name="tables"/></button>
            <button type="button" className="ghost icon-button" aria-label="Lista compacta" aria-pressed={layout==='list'} onClick={()=>setLayout('list')}><Icon name="list"/></button>
          </div>
        </div>
        <nav className="order-entry-categories" aria-label="Categorias">
          {[{id:'',nome:'Todos'},...menu.categorias].map(c=><button key={c.id} className="ghost" aria-pressed={category===c.id} onClick={()=>setCategory(c.id)}>{c.nome}</button>)}
        </nav>
        <div className="order-catalog-heading"><h2>Cardápio</h2><span>{visibleProducts.length} {visibleProducts.length===1?'produto':'produtos'}</span></div>
        {!visibleProducts.length&&<p>Nenhum produto disponível neste filtro.</p>}
        <div className="order-catalog" data-layout={layout}>{visibleProducts.map(p=>{
          const selected=cart.filter(item=>item.produto_id===p.id);
          const quantity=selected.reduce((sum,item)=>sum+item.quantidade,0);
          return <article key={p.id} className="order-product" data-selected={quantity>0}>
            <div className="order-product-photo" aria-hidden="true">{p.foto&&photos[p.foto]?<img src={photos[p.foto]} alt="" loading="lazy" decoding="async"/>:<Icon name="menu" size={26}/>}</div>
            <div className="order-product-name"><h3>{canOrder?<button type="button" className="text-button order-product-note" aria-label={p.nome+' · Observações e adicionais'} disabled={!editable} onClick={()=>choose(p,selected.at(-1))}>{p.nome}</button>:p.nome}</h3>
              {p.descricao&&<p className="qr-product-description">{p.descricao}</p>}<strong>{currency(p.preco)}</strong>
            </div>
            {canOrder&&<div className="order-product-quantity"><button type="button" className="ghost" disabled={!editable||!quantity} aria-label={'Diminuir '+p.nome} onClick={()=>remove(p.id)}>−</button>
              <output aria-label={'Quantidade de '+p.nome}>{quantity}</output>
              <button type="button" disabled={!editable} aria-label={'Adicionar '+p.nome} onClick={()=>add(p)}>+</button></div>}
          </article>;
        })}</div>
        {statuses.length>0&&<details className="qr-history"><summary>Minhas solicitações</summary>
          <ul>{statuses.map(status=><li key={status.id}><strong>{labels[status.situacao]}</strong> · {new Date(status.criado_em).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</li>)}</ul>
        </details>}
        {(canOrder||cart.length>0||attempt)&&<div className="order-entry-footer"><div className="order-entry-footer-inner">
          <div className="order-entry-subtotal" aria-live="polite"><div><span>{count} {count===1?'item selecionado':'itens selecionados'}</span><strong>{currency(total)}</strong></div><Icon name="cart" size={24}/></div>
          <button type="button" aria-haspopup="dialog" disabled={!count&&!attempt} onClick={()=>{setReview(true);setMessage('');}}>Revisar pedido <Icon name="chevron"/></button>
        </div></div>}
        {(product||review)&&<BottomSheet title={product?.nome??'Revisar pedido'} onClose={()=>{if(!busy){setProduct(undefined);setReview(false);}}}>
          {product?<form ref={focusForm} key={editing?.id??product.id} onSubmit={saveLine}>
            {formError&&<p role="alert">{formError}</p>}
            {product.grupos.map(group=><fieldset key={group.id}><legend>{group.nome} · {group.minimo} a {group.maximo}</legend>
              {group.opcoes.map(o=><label key={o.id}><input type="checkbox" name="adicional" value={o.id} defaultChecked={editing?.adicionais.some(a=>a.id===o.id)}/>{o.nome} · {currency(o.preco)}</label>)}
            </fieldset>)}
            <label>Quantidade<input name="quantidade" type="number" min="1" max="99" required defaultValue={editing?.quantidade??1}/></label>
            <label>Observações<textarea name="observacoes" maxLength={500} defaultValue={editing?.observacoes}/></label>
            <div className="operation-actions"><button disabled={!editable}>Salvar item</button><button type="button" className="ghost" onClick={()=>setProduct(undefined)}>Voltar</button></div>
          </form>:<>
            {message&&<p role="status" className="notice">{message}</p>}
            {!editable&&!attempt&&cart.length>0&&<div><p>Este carrinho pertence a um atendimento que já não recebe pedidos.</p>
              <button type="button" className="ghost" onClick={()=>{setCart([]);setReview(false);setReviewPrices(false);}}>Limpar carrinho</button></div>}
            {attempt&&<p>Confirme novamente para verificar o envio anterior.</p>}
            {cart.map(line=><article key={line.id} className="qr-review-line">
              <div><strong>{line.quantidade} × {line.nome} · {currency(amount(line))}</strong>{line.adicionais.length>0&&<p>{line.adicionais.map(a=>a.nome).join(', ')}</p>}{line.observacoes&&<p>{line.observacoes}</p>}</div>
              <div className="operation-actions"><button type="button" className="ghost" disabled={!editable||!menu.produtos.some(p=>p.id===line.produto_id)} onClick={()=>{const p=menu.produtos.find(p=>p.id===line.produto_id);if(p)choose(p,line);}}>Editar</button>
                <button type="button" className="ghost" disabled={!!attempt||busy} onClick={()=>setCart(items=>items.filter(item=>item.id!==line.id))}>Remover</button></div>
            </article>)}
            <p><strong>Subtotal {currency(total)}</strong></p>
            {reviewPrices&&editable&&cart.length>0&&<button type="button" className="ghost" onClick={()=>{
              setCart(items=>items.flatMap(item=>{
                const p=menu.produtos.find(product=>product.id===item.produto_id);
                if(!p)return [];
                const options=p.grupos.flatMap(group=>group.opcoes);
                return [{...item,nome:p.nome,preco:p.preco,
                  adicionais:item.adicionais.flatMap(option=>options.filter(current=>current.id===option.id))}];
              }));
              setReviewPrices(false);setMessage('Confira os valores e adicionais atualizados antes de enviar.');
            }}>Atualizar itens e preços</button>}
            <button type="button" disabled={busy||(!attempt&&(!editable||!cart.length||reviewPrices))} onClick={send}>{busy?'Enviando…':attempt?'Verificar envio':'Enviar solicitação'}</button>
          </>}
        </BottomSheet>}
      </>}
  </div></div></main>;
}
