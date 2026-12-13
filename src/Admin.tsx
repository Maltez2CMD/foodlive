import { focusDetailsForm, focusForm } from './formFocus';
import { SlidingTabs } from './Motion';
﻿import { Skeleton } from './Design';
import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import { watchChanges } from './realtime';
type Row={id:string;nome:string;[key:string]:unknown};
type Field={key:string;label:string;type?:string;options?:{value:string;label:string}[];min?:number;max?:number;step?:string;required?:boolean};
const tables=['mesas','setores','categorias','produtos','grupos_adicionais','opcoes_adicionais','usuarios','usuarios_setores'] as const;
type Table=typeof tables[number];
const titles:Record<Table,string>={mesas:'Mesas',setores:'Setores',categorias:'Categorias',produtos:'Produtos',grupos_adicionais:'Grupos de adicionais',opcoes_adicionais:'Opções de adicionais',usuarios:'Funcionários',usuarios_setores:'Vínculos'};
const dependencies:Partial<Record<Table,Table[]>>={
  produtos:['produtos','categorias','setores'],grupos_adicionais:['grupos_adicionais','produtos'],
  opcoes_adicionais:['opcoes_adicionais','grupos_adicionais'],usuarios_setores:['usuarios_setores','usuarios','setores'],
};

const text=(x:unknown)=>String(x??'');
export default function Admin({db,rid,owner,initialTab,fixedTab=false,startCreating=false}:{db:SupabaseClient;rid:string;owner:boolean;initialTab?:string;fixedTab?:boolean;startCreating?:boolean}){
 const [data,setData]=useState<Partial<Record<Table,Row[]>>>({}),[tab,setTab]=useState<Table|'config'>(initialTab==='config'?'config':tables.find(t=>t===initialTab)??'mesas'),[editing,setEditing]=useState<Row|null>(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[settings,setSettings]=useState<Row|null>(null),[photos,setPhotos]=useState<Record<string,string>>({});
 const loadSequence=React.useRef(0);
 const [search,setSearch]=useState('');
 const [page,setPage]=useState(0);
 const [totalRows,setTotalRows]=useState(0);
 const [catalogFilter,setCatalogFilter]=useState('');
 const [availability,setAvailability]=useState('');
 const [creating,setCreating]=useState(startCreating);
 const [loading,setLoading]=useState(true);
 const [categoryId,setCategoryId]=useState('');
 const [productSector,setProductSector]=useState('');
 const [directOverride,setDirectOverride]=useState<boolean>();

 const [categoryDraft,setCategoryDraft]=useState('');
 const [showCategoryEditor,setShowCategoryEditor]=useState(false);
 const [savingCategory,setSavingCategory]=useState(false);

 function resetCategory(id='',keepProductOptions=false){
   if(!keepProductOptions){setProductSector('');setDirectOverride(undefined);}
   setCategoryId(id);
   setCategoryDraft('');
   setShowCategoryEditor(false);
 }

 async function createProductCategory(){
   const nome=categoryDraft.trim();
   if(!nome||savingCategory||busy)return;
   setSavingCategory(true);
   setMsg('');
   try{
     const {data:category,error}=await db.from('categorias')
       .insert({restaurante_id:rid,nome,ordem:0,ativo:true})
       .select('id,nome,ativo').single();
     if(error)throw error;
     setData(previous=>({...previous,categorias:[...(previous.categorias??[]),category]}));
     resetCategory(category.id,true);
     setMsg('Categoria criada e selecionada.');
   }catch(error){
     setMsg(err(error));
   }finally{
     setSavingCategory(false);
   }
 }
 const rows=(t:Table)=>data[t]??[];
 const directDefault=rows('setores').some(row=>row.id===productSector&&row.nome.trim().toLowerCase()==='bar')
   ||rows('categorias').some(row=>row.id===categoryId&&/\b(bebidas?|refrigerantes?)\b/i.test(row.nome));
 async function load(target:Table|'config'=tab,showLoading=true){
   const sequence=++loadSequence.current;if(showLoading)setLoading(true);
   try{
     if(target==='config'){
       const {data:r,error}=await db.from('restaurantes').select('*').eq('id',rid).single();if(error)throw error;
       if(sequence===loadSequence.current)setSettings(r);
       return;
     }
     const needed=dependencies[target]??[target];
     const entries=await Promise.all(needed.map(async t=>{
       let query=db.from(t).select('*',{count:'exact'}).eq('restaurante_id',rid);
       if(t===target){
         if(search&&t!=='usuarios_setores')query=query.ilike('nome','%'+search.replaceAll('%','\\%').replaceAll('_','\\_')+'%');
         if(t==='produtos'&&catalogFilter)query=query.eq('categoria_id',catalogFilter);
         if(t==='produtos'&&availability)query=query.eq('disponivel',availability==='available');
         query=query.order(t==='usuarios_setores'?'usuario_id':'nome').range(page*10,page*10+9);
       }
       const {data,error,count}=await query;if(error)throw error;
       if(t===target&&sequence===loadSequence.current)setTotalRows(count??data?.length??0);
       return [t,data??[]] as const;
     }));
     if(sequence!==loadSequence.current)return;
     const loaded=Object.fromEntries(entries) as Partial<Record<Table,Row[]>>;
     setData(previous=>({...previous,...loaded}));
     if(needed.includes('produtos')){
       const pairs=await Promise.all((loaded.produtos??[]).filter(p=>p.foto).map(async p=>{const {data}=await db.storage.from('cardapio').createSignedUrl(text(p.foto),3600);return [p.id,data?.signedUrl??''];}));
       if(sequence===loadSequence.current)setPhotos(Object.fromEntries(pairs));
     }
   }finally{if(sequence===loadSequence.current)setLoading(false);}
 }
 const err=(e:unknown)=>e&&typeof e==='object'&&'message' in e?String(e.message):String(e);
 useEffect(()=>{
   let first=true;
   const sources=tab==='config'?[{table:'restaurantes',filter:`id=eq.${rid}`}]:dependencies[tab]??[tab];
   const stop=watchChanges(db,rid,sources,()=>{
     const request=load(tab,first);first=false;return request;
   },e=>setMsg(err(e)));
   return ()=>{loadSequence.current++;stop();};
 },[db,rid,tab,page,search,catalogFilter,availability]);
 async function changeAvailability(row:Row){
   if(busy)return;
   const disponivel=row.disponivel===false;
   setBusy(true);setMsg('');
   try{
     const {error}=await db.from('produtos').update({disponivel}).eq('id',row.id).eq('restaurante_id',rid).select('id').single();
     if(error)throw error;
     if(availability&&page>0&&rows('produtos').length===1)setPage(page-1);
     else await load('produtos',false);
     setMsg(disponivel?`${row.nome} voltou ao cardápio.`:`${row.nome} foi retirado do cardápio. O histórico foi preservado.`);
   }catch(error){setMsg(err(error));}finally{setBusy(false);}
 }
 function choose(t:Table|'config'){setTab(t);setEditing(null);setMsg('');setSearch('');setPage(0);setCreating(false);resetCategory();}
 const options=(t:Table)=>rows(t).map(r=>({value:r.id,label:r.nome+(r.ativo===false?' (inativo)':'')}));
 const name:Field={key:'nome',label:'Nome',required:true};const active:Field={key:'ativo',label:'Ativo',type:'checkbox'};const available:Field={key:'disponivel',label:'Disponível',type:'checkbox'};
 const fields:Partial<Record<Table,Field[]>>={mesas:[name,{key:'ambiente',label:'Ambiente'},{key:'capacidade',label:'Capacidade',type:'number',min:1,max:500},active],setores:[name,active],categorias:[name,{key:'ordem',label:'Ordem',type:'number',min:0,required:true},active],produtos:[name,{key:'descricao',label:'Descrição'},{key:'categoria_id',label:'Categoria',required:true},{key:'setor_id',label:'Setor',options:options('setores'),required:true},{key:'direto_na_conta',label:'Lançar direto na conta da mesa',type:'checkbox'},{key:'preco',label:'Preço (R$)',type:'number',min:0,step:'0.01',required:true},available],grupos_adicionais:[name,{key:'produto_id',label:'Produto',options:options('produtos'),required:true},{key:'minimo',label:'Mínimo',type:'number',min:0,required:true},{key:'maximo',label:'Máximo',type:'number',min:0,required:true},{key:'obrigatorio',label:'Obrigatório',type:'checkbox'},active],opcoes_adicionais:[name,{key:'grupo_id',label:'Grupo',options:options('grupos_adicionais'),required:true},{key:'preco',label:'Preço (R$)',type:'number',min:0,step:'0.01',required:true},available]};
 if(tab==='categorias')fields.categorias?.splice(1,0,{key:'tipo_cardapio',label:'Aba no cardápio do garçom',options:[{value:'COMIDA',label:'Comidas'},{value:'BEBIDA',label:'Bebidas'}]});
 function field(f:Field,r:Row|null){
  if(f.key==='direto_na_conta')return <div key={f.key} className='inline-category-editor'><label className='checkbox'><input type='checkbox' name={f.key} checked={directOverride??(r?Boolean(r[f.key]):directDefault)} onChange={e=>setDirectOverride(e.target.checked)}/>{f.label}</label><small>Para bebidas e itens que não precisam passar por preparo.</small></div>;
  if(f.key==='categoria_id'){
    const categories=rows('categorias').filter(category=>category.ativo!==false||category.id===categoryId);
    return <div className="product-category-field" key={f.key}>
      <label>Categoria
        <select name="categoria_id" value={categoryId} onChange={e=>setCategoryId(e.target.value)} required disabled={loading||savingCategory}>
          <option value="">{loading?'Carregando categorias…':categories.length?'Selecione a categoria':'Nenhuma categoria ativa'}</option>
          {categories.map(category=><option key={category.id} value={category.id}>{category.nome}{category.ativo===false?' (inativa)':''}</option>)}
        </select>
      </label>
      {!showCategoryEditor?<button type="button" className="ghost" disabled={busy||loading}
        onClick={()=>setShowCategoryEditor(true)}>Criar categoria</button>:
        <div className="inline-category-editor">
          <label>Nome da categoria<input ref={focusForm} value={categoryDraft} maxLength={100}
            onChange={e=>setCategoryDraft(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void createProductCategory();}}}/></label>
          <div className="operation-actions">
            <button type="button" disabled={!categoryDraft.trim()||savingCategory||busy} onClick={()=>void createProductCategory()}>
              {savingCategory?'Criando…':'Salvar categoria'}
            </button>
            <button type="button" className="ghost" disabled={savingCategory} onClick={()=>{setCategoryDraft('');setShowCategoryEditor(false);}}>Cancelar</button>
          </div>
        </div>}
    </div>;
  }
  const d=r?.[f.key];return <label key={f.key}>{f.label}{f.options?<select name={f.key} defaultValue={text(d)} onChange={f.key==='setor_id'?e=>setProductSector(e.target.value):undefined} required={f.required} disabled={!!r&&['produto_id','grupo_id'].includes(f.key)}><option value="">Selecione</option>{f.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:f.type==='checkbox'?<input name={f.key} type="checkbox" defaultChecked={d===undefined?f.key!=='obrigatorio':Boolean(d)}/>:<input name={f.key} type={f.type??'text'} defaultValue={d===undefined&&f.type==='number'&&f.required?'0':text(d)} required={f.required} min={f.min} max={f.max} step={f.step} maxLength={f.type==='number'?undefined:200}/>}</label>}
 async function save(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(savingCategory)return;const form=e.currentTarget;const f=new FormData(form);setBusy(true);setMsg('');try{
 if(tab==='config'){const {error}=await db.rpc('configurar_restaurante',{p_nome:f.get('nome'),p_tipo:f.get('tipo'),p_whatsapp:f.get('whatsapp'),p_atraso:Number(f.get('limite_atraso'))});if(error)throw error;}
 else {const payload:Record<string,unknown>={};for(const x of fields[tab]??[]){if(editing&&['produto_id','grupo_id'].includes(x.key))continue;if(x.key==='direto_na_conta'&&!f.has(x.key)&&!Object.hasOwn(editing??{},x.key))continue;payload[x.key]=x.key==='tipo_cardapio'?(f.get(x.key)||null):x.type==='checkbox'?f.has(x.key):x.type==='number'?(f.get(x.key)===''&&!x.required?null:Number(f.get(x.key))):text(f.get(x.key)).trim();}if(tab==='produtos'){const file=f.get('foto');if(file instanceof File&&file.size){if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5242880)throw new Error('Use imagem JPG, PNG ou WebP de até 5 MB.');const path=`${rid}/${crypto.randomUUID()}.${file.type.split('/')[1]}`;const {error}=await db.storage.from('cardapio').upload(path,file);if(error)throw error;payload.foto=path;}}const q=editing?db.from(tab).update(payload).eq('id',editing.id).eq('restaurante_id',rid).select('id').single():db.from(tab).insert({...payload,restaurante_id:rid}).select('id').single();const {error}=await q;if(error)throw error;}
 setEditing(null);resetCategory();await load();setMsg('Cadastro salvo.');form.reset();
 }catch(e){const detail=err(e);setMsg(detail.includes('direto_na_conta')?'Aplique a migração de bebidas para ativar o lançamento direto na conta.':detail);}finally{setBusy(false);}}
 const current=tab==='config'?[]:rows(tab).filter(r=>[r.nome,r.login,r.perfil].some(value=>text(value).toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')))&&(tab!=='produtos'||!catalogFilter||r.categoria_id===catalogFilter));
 const pageSize=10;
 const lastPage=Math.max(0,Math.ceil(totalRows/pageSize)-1);
 const currentPage=Math.min(page,lastPage);
 const shown=current;
 const showForm=tab==='config'||creating||editing!==null;
 const canManage=tab!=='usuarios';
 return <div className="adminpanel admin-suite"><div className="admin-title"><h2>{fixedTab&&tab!=='config'?titles[tab]:'Cadastros do restaurante'}</h2></div><div className={'restaurant-admin'+(fixedTab?' fixed-catalog':'')}>{(!fixedTab||initialTab==='grupos_adicionais')&&<SlidingTabs label="Cadastros do restaurante">{tables.filter(t=>fixedTab?['grupos_adicionais','opcoes_adicionais'].includes(t):t!=='usuarios_setores').map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'':'ghost'} onClick={()=>choose(t)}>{titles[t]}</button>)}{!fixedTab&&owner&&<button aria-pressed={tab==='config'} className={tab==='config'?'':'ghost'} onClick={()=>choose('config')}>Configurações</button>}</SlidingTabs>}<div className="admin-workspace">{msg&&<p className="notice" role="status">{msg}</p>}<section className="admin-catalog">
  <div className="panel-heading">
    <h3>{tab==='config'?'Dados do estabelecimento':titles[tab]}</h3>
    {tab!=='config'&&canManage&&<button aria-expanded={creating} onClick={()=>{setEditing(null);resetCategory();setCreating(!creating);}}>{creating?'Fechar cadastro':'Novo cadastro'}</button>}
  </div>
  {tab==='mesas'&&<details className="batch-tables" onToggle={focusDetailsForm}><summary>Cadastrar mesas em sequência</summary>
    <form className="sheet-form" onSubmit={event=>{
      event.preventDefault();if(busy)return;
      const input=new FormData(event.currentTarget);
      setBusy(true);setMsg('');
      void Promise.resolve(db.rpc('cadastrar_mesas',{p_inicio:Number(input.get('inicio')),p_quantidade:Number(input.get('quantidade'))}))
        .then(async({data,error})=>{
          if(error)throw error;
          await load();setMsg(String(data)+' mesa(s) cadastrada(s).');
        }).catch(e=>setMsg(err(e))).finally(()=>setBusy(false));
    }}>
      <label>Começar no número<input name="inicio" type="number" min="1" max="10000" defaultValue="1" required/></label>
      <label>Quantidade de mesas<input name="quantidade" type="number" min="1" max="200" defaultValue="5" required/></label>
      <button disabled={busy}>Cadastrar sequência</button>
    </form>
  </details>}
  {!canManage&&<p>As contas da equipe são gerenciadas pelo administrador do FoodLive.</p>}
  {tab!=='config'&&<div className="orders-toolbar"><label className="admin-search">Buscar<input type="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>{tab==='produtos'&&<><label>Categoria<select value={catalogFilter} onChange={e=>{setCatalogFilter(e.target.value);setPage(0);}}><option value="">Todas</option>{rows('categorias').map(category=><option key={category.id} value={category.id}>{category.nome}</option>)}</select></label><label>Disponibilidade<select value={availability} onChange={e=>{setAvailability(e.target.value);setPage(0);}}><option value="">Todos</option><option value="available">No cardápio</option><option value="unavailable">Fora do cardápio</option></select></label></>}</div>}
  {tab!=='config'&&loading&&<Skeleton label="Carregando registros…"/>}
  {tab!=='config'&&!loading&&!current.length&&<p className="admin-empty">{search?'Nenhum registro corresponde à busca.':'Nenhum registro cadastrado.'}</p>}  {tab==='produtos'&&shown.length>0&&<div className="sales-table-wrap" role="region" tabIndex={0} aria-label="Produtos do cardápio"><table className="sales-table product-register">
    <thead><tr><th scope="col">Produto</th><th scope="col">Categoria</th><th scope="col">Preço</th><th scope="col">Setor</th><th scope="col">Disponibilidade</th><th scope="col">Ações</th></tr></thead>
    <tbody>{shown.map(row=><tr key={row.id}><th scope="row"><div className="register-product">
      {photos[row.id]&&<img className="productphoto" src={photos[row.id]} alt=""/>}<div>{row.nome}{row.direto_na_conta===true&&<small>Direto na conta</small>}</div>
    </div></th><td>{rows('categorias').find(category=>category.id===row.categoria_id)?.nome??'—'}</td>
    <td>{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(row.preco))}</td>
    <td>{rows('setores').find(sector=>sector.id===row.setor_id)?.nome??'—'}</td>
    <td><span className={'admin-status'+(row.disponivel===false?'':' is-active')}>{row.disponivel===false?'Indisponível':'Disponível'}</span></td>
    <td><div className="operation-actions"><button className="ghost" aria-label={'Editar '+row.nome} onClick={()=>{setCreating(false);setEditing(row);resetCategory(text(row.categoria_id));}}>Editar</button><button className="text-button" disabled={busy||editing?.id===row.id} aria-label={`${row.disponivel===false?'Reativar':'Retirar do cardápio'} ${row.nome}`} onClick={()=>void changeAvailability(row)}>{row.disponivel===false?'Reativar':'Retirar do cardápio'}</button></div></td>
    </tr>)}</tbody>
  </table></div>}{tab!=='config'&&tab!=='produtos'&&<ul className="admin-records">{shown.map(r=><li key={r.id}>

    <div><strong>{r.nome}</strong><p>{r.preco!==undefined?new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(r.preco)):null}{r.perfil?String(r.perfil)+' · '+text(r.login):null}</p></div>
    <span className={'admin-status'+(r.ativo===false||r.disponivel===false?'':' is-active')}>{r.disponivel===false?'Indisponível':r.ativo===false?'Inativo':'Ativo'}</span>
    {canManage&&<button className="ghost" aria-label={'Editar '+r.nome} aria-pressed={editing?.id===r.id} onClick={()=>{setCreating(false);setEditing(r);resetCategory(text(r.categoria_id));}}>Editar</button>}
  </li>)}</ul>}{lastPage>0&&<nav className="catalog-pages" aria-label="Paginação do cadastro"><button className="ghost" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Anterior</button><span>Página {currentPage+1} de {lastPage+1}</span><button className="ghost" disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>Próxima</button></nav>}{showForm&&canManage&&<div className="admin-editor">{tab!=="config"&&<h3>{editing?"Editar "+editing.nome:"Novo cadastro"}</h3>}<form ref={tab!=='config'?focusForm:undefined} key={`${tab}-${editing?.id??'new'}`} onSubmit={save}>{tab==='config'?settings&&<>{field(name,settings)}{field({key:'tipo',label:'Tipo',options:['Restaurante','Bar','Lanchonete','Pizzaria','Outro'].map(x=>({value:x,label:x})),required:true},settings)}{field({key:'whatsapp',label:'WhatsApp'},settings)}{field({key:'limite_atraso',label:'Limite de atraso (minutos)',type:'number',min:1,max:1440,required:true},settings)}</>:<>{(fields[tab]??[]).map(f=>field(f,editing))}{tab==='produtos'&&<label>Foto (opcional)<input name="foto" type="file" accept="image/jpeg,image/png,image/webp"/></label>}</>}<div className="links"><button disabled={busy||savingCategory||(tab==='config'&&!settings)||(tab==='produtos'&&!categoryId)}>{busy?'Salvando…':editing||tab==='config'?'Salvar alterações':'Cadastrar'}</button>{editing&&<button type="button" className="ghost" onClick={()=>{setEditing(null);setCreating(false);}}>Cancelar edição</button>}</div></form></div>}</section></div></div></div>;
}












