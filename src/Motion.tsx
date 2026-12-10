import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './motion.css';

export function TextState({text}:{text:string}){
  const [state,setState]=useState({current:text,previous:''});
  useLayoutEffect(()=>{
    if(text!==state.current)setState({current:text,previous:state.current});
  },[text,state.current]);
  return <span className="t-text-swap">
    {state.previous&&<span key={'out-'+state.current} className="t-text-swap-out" aria-hidden="true">{state.previous}</span>}
    <span key={state.current} className={state.previous?'t-text-swap-in':undefined}>{state.current}</span>
  </span>;
}

export function SlidingTabs({as:Tag='nav',label,className='',children}:{as?:'nav'|'div';label:string;className?:string;children:ReactNode}){
  const host=useRef<HTMLElement|null>(null);
  const pill=useRef<HTMLSpanElement>(null);
  const measurement=useRef<(snap:boolean)=>void>(()=>undefined);
  useLayoutEffect(()=>{
    const bar=host.current;
    const marker=pill.current;
    if(!bar||!marker)return;
    measurement.current=(snap)=>{
      const active=bar.querySelector<HTMLElement>(':scope > [aria-pressed="true"], :scope > [aria-selected="true"]');
      if(!active||!active.offsetWidth){delete bar.dataset.tabsReady;return;}
      if(snap||bar.dataset.tabsReady!== 'true')marker.style.transition='none';
      Object.assign(marker.style,{
        width:active.offsetWidth+'px',height:active.offsetHeight+'px',
        transform:`translate(${active.offsetLeft}px, ${active.offsetTop}px)`,
        borderRadius:getComputedStyle(active).borderRadius,
      });
      bar.dataset.tabsReady='true';
      if(marker.style.transition){void marker.offsetWidth;marker.style.removeProperty('transition');}
    };
    measurement.current(true);
    const resize=new ResizeObserver(()=>measurement.current(true));
    resize.observe(bar);
    return ()=>resize.disconnect();
  },[]);
  useLayoutEffect(()=>{measurement.current(false);});
  return <Tag className={`t-tabs ${className}`} aria-label={label} role={Tag==='div'?'group':undefined} ref={(node)=>{host.current=node;}}>
    <span className="t-tabs-pill" ref={pill} aria-hidden="true"/>
    {children}
  </Tag>;
}
