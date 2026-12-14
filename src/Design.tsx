import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

const paths = {
  panel:'M3 3h18v18H3z M9 3v18', dashboard:'M3 3h7v9H3z M14 3h7v5h-7z M14 12h7v9h-7z M3 16h7v5H3z',
  orders:'M6 3h12l2 3v15l-4-2-4 2-4-2-4 2V6z M8 9h8 M8 13h8',
  tables:'M3 4h18v16H3z M3 10h18 M9 10v10 M15 10v10',
  menu:'M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1-2-2Zm0 0a2 2 0 0 1 2-2h14 M8 7h8 M8 11h6',
  settings:'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M15 10v4 M10 16v4',
  people:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4 M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  cart:'M2 3h3l2.5 12h12l2-8H6 M9 20h.01 M18 20h.01',
  search:'M16 16l5 5 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  moon:'M20 15a8 8 0 0 1-11-11 8.5 8.5 0 1 0 11 11z',
  sun:'M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M6.3 17.7l-1.4 1.4 M19.1 4.9l-1.4 1.4 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  eye:'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  eyeOff:'m3 3 18 18 M10 6a12 12 0 0 1 2-.2c6.4 0 10 6.2 10 6.2s-.7 1.3-2.1 2.6 M6.1 6.1C3.4 8.2 2 12 2 12s3.6 6 10 6c1.5 0 2.8-.3 3.9-.8',
  chevron:'m9 18 6-6-6-6', close:'m6 6 12 12 M18 6 6 18',
  list:'M8 6h13 M8 12h13 M8 18h13 M3 6h1 M3 12h1 M3 18h1',
  board:'M3 4h5v16H3z M10 4h5v11h-5z M17 4h4v14h-4z',
  expand:'M14 3h7v7 M21 14v7h-7 M10 21H3v-7 M3 10V3h7',
  clock:'M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  check:'m5 12 4 4L19 6', lock:'M5 11h14v10H5z M8 11V7a4 4 0 1 1 8 0v4',
  chart:'M3 3v18h18 M7 14l4-4 4 2 5-6', more:'M5 12h1 M11.5 12h1 M18 12h1',
  pix:'M3.5 9.8 9.6 3.7a3.4 3.4 0 0 1 4.8 0l6.1 6.1a3.1 3.1 0 0 1 0 4.4l-6.1 6.1a3.4 3.4 0 0 1-4.8 0l-6.1-6.1a3.1 3.1 0 0 1 0-4.4z M3 9h4l4.1 4.1a1.3 1.3 0 0 0 1.8 0L17 9h4 M3 15h4l3-3 M21 15h-4l-3-3',
  card:'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M2 10h20 M6 15h4',
  cash:'M3 6h18v12H3z M3 10a4 4 0 0 0 4-4 M21 10a4 4 0 0 1-4-4 M3 14a4 4 0 0 1 4 4 M21 14a4 4 0 0 0-4 4 M14 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0z',
  counter:'M2 12h20v3H2z M5 15v6h14v-6 M6 9a6 6 0 0 1 12 0 M4 9h16 M12 3V2',
} as const;
export type IconName=keyof typeof paths;
export function Icon({name,size=18}:{name:IconName;size?:number}){
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
export type Destination={id:string;label:string;icon:IconName;group:string};
export function ThemeButton({theme,toggle}:{theme:string;toggle:()=>void}){
  const label=theme==='dark'?'Ativar tema claro':'Ativar tema escuro';
  return <button type="button" className="icon-button" onClick={toggle} title={label} aria-label={label}><Icon name={theme==='dark'?'sun':'moon'}/></button>;
}
export function PasswordInput({name='senha',minimum,autocomplete='current-password'}:{name?:string;minimum?:number;autocomplete?:string}){
  const [visible,setVisible]=useState(false);
  return <span className="password-field">
    <input name={name} type={visible?'text':'password'} minLength={minimum} autoComplete={autocomplete} required/>
    <button className="icon-button" type="button" aria-label={visible?'Ocultar senha':'Mostrar senha'} onClick={()=>setVisible(!visible)}>
      <Icon name={visible?'eyeOff':'eye'}/>
    </button>
  </span>;
}
export function Skeleton({label='Carregando…'}:{label?:string}){
  return <div className="loading-panel" role="status"><span>{label}</span><span aria-hidden="true"/><span aria-hidden="true"/><span aria-hidden="true"/></div>;
}
export function AppShell({name,identity,logo,items,active,select,theme,toggle,profile,children}:{
  name:string;identity:string;logo?:string;items:Destination[];active:string;select:(id:string)=>void;
  theme:string;toggle:()=>void;profile:ReactNode;children:ReactNode;
}){
  const [compact,setCompact]=useState(()=>localStorage.getItem('foodlive-sidebar')==='compact');
  const [mobile,setMobile]=useState(false);
  const sidebar=useRef<HTMLElement>(null);
  const menuButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!mobile)return;
    const desktop=matchMedia('(min-width: 60rem)');
    const close=()=>setMobile(false);
    desktop.addEventListener('change',close);
    const menu=sidebar.current;
    (menu?.querySelector<HTMLButtonElement>('button[aria-current]')??menu?.querySelector<HTMLButtonElement>('.sidebar-group button'))?.focus();
    return ()=>{
      desktop.removeEventListener('change',close);
      menuButton.current?.focus({preventScroll:true});
    };
  },[mobile]);
  const [query,setQuery]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const activeItem=items.find(item=>item.id===active);
  const groups=[...new Set(items.map(item=>item.group))];
  const match=items.filter(item=>item.label.toLocaleLowerCase('pt-BR').includes(query.trim().toLocaleLowerCase('pt-BR')));
  function openSearch(){
    if(document.querySelector('dialog:modal'))return;
    setMobile(false);setQuery('');dialog.current?.showModal();
    dialog.current?.querySelector('input')?.focus();
  }
  useEffect(()=>{
    const keyboard=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}
      if(event.key==='Escape')setMobile(false);
    };
    window.addEventListener('keydown',keyboard);
    return ()=>window.removeEventListener('keydown',keyboard);
  },[]);
  function go(id:string){select(id);setMobile(false);dialog.current?.close();}
  return <div className={'product-shell'+(compact?' is-compact':'')+(mobile?' nav-open':'')}>
    <aside ref={sidebar} id="modules" className="product-sidebar" aria-label="Menu do sistema">
      <div className="shell-identity"><img src={logo||'/icon-192.png'} alt="" width={36} height={36}/><div><strong>{name}</strong><small>{identity}</small></div>{mobile&&<button type="button" className="icon-button" aria-label="Fechar menu" onClick={()=>setMobile(false)}><Icon name="close"/></button>}</div>
      <nav aria-label="Módulos do sistema">{groups.map(group=><div className="sidebar-group" key={group}>
        <p>{group}</p>{items.filter(item=>item.group===group).map(item=><button type="button" key={item.id} aria-current={active===item.id?'page':undefined} onClick={()=>go(item.id)} title={item.label}>
          <Icon name={item.icon}/><span>{item.label}</span>
        </button>)}
      </div>)}</nav>
    </aside>
    {mobile&&<button type="button" className="nav-scrim" aria-hidden="true" tabIndex={-1} onClick={()=>setMobile(false)}/>}
    <div className="shell-body" inert={mobile}>
      <header className="product-toolbar">
        <button className="icon-button desktop-toggle" type="button" aria-label={compact?'Expandir menu':'Recolher menu'} onClick={()=>{setCompact(!compact);localStorage.setItem('foodlive-sidebar',compact?'expanded':'compact');}}><Icon name="panel"/></button>
        <button ref={menuButton} aria-controls="modules" className="icon-button mobile-toggle" type="button" aria-label="Abrir menu" aria-expanded={mobile} onClick={()=>setMobile(!mobile)}><Icon name="panel"/></button>
        <div className="breadcrumbs"><span>FoodLive</span><Icon name="chevron" size={14}/><strong>{activeItem?.label??name}</strong></div>
        <div className="toolbar-actions">
          <button aria-label="Buscar módulo" className="shell-search" type="button" onClick={openSearch}><Icon name="search" size={16}/><span>Buscar módulo</span><kbd>Ctrl K</kbd></button>
          <ThemeButton theme={theme} toggle={toggle}/>
          {profile}
        </div>
      </header>
      <div className="shell-content">{children}</div>
    </div>
    <dialog className="command-dialog" ref={dialog} aria-labelledby="command-title">
      <div className="panel-heading"><h2 id="command-title">Ir para um módulo</h2><button type="button" className="icon-button" aria-label="Fechar busca" onClick={()=>dialog.current?.close()}><Icon name="close"/></button></div>
      <input type="search" aria-label="Buscar módulo" autoFocus value={query} onChange={e=>setQuery(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&match[0])go(match[0].id);}}/>
      <ul>{match.map(item=><li key={item.id}><button className="ghost" type="button" onClick={()=>go(item.id)}><Icon name={item.icon}/>{item.label}</button></li>)}</ul>
      {!match.length&&<p>Nenhum módulo encontrado.</p>}
    </dialog>
  </div>;
}
