import {useEffect,useState,useRef} from 'react';
import type {FormEvent,ReactNode} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Restaurant} from '../Management';
import {Skeleton} from '../Design';
export const money=(n:unknown)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n??0));
export const date=(value:unknown)=>value?new Date(String(value).length===10?String(value)+'T12:00:00':String(value)).toLocaleDateString('pt-BR'):'—';
export const dt=(value:unknown)=>value?new Date(String(value)).toLocaleString('pt-BR'):'—';
export const msg=(e:unknown)=>e&&typeof e==='object'&&'message'in e?String(e.message):String(e);
export function Notice({children}: {children:ReactNode}){return <p className="notice" role="status">{children}</p>;}
export function Metrics({items}:{items:[string,string|number][]}){return <dl className="admin-metrics">{items.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;}
export function useRpc<T>(db:SupabaseClient,name:string,args:Record<string,unknown>={}){
  const [data,setData]=useState<T>();const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [reload,setReload]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);setError('');void Promise.resolve(db.rpc(name,args)).then(({data,error})=>{if(!active)return;if(error)setError(error.message);else setData(data as T);}).catch((e:unknown)=>{if(active)setError(msg(e));}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[db,name,JSON.stringify(args),reload]);
  return {data,error,loading,refresh:()=>setReload(n=>n+1)};
}

