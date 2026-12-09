import type {SupabaseClient} from '@supabase/supabase-js';
import {Platform,type Restaurant} from './Management';
import {PlatformOverview} from './platform/Overview';
import {PlatformUsers} from './platform/Users';
import {PlatformFinance} from './platform/Finance';
import {PlatformSupport} from './platform/Support';
import {PlatformAudit} from './platform/Audit';
import {PlatformHealth} from './platform/Health';
import {PlatformInstallation} from './platform/Installation';
type PageProps={db:SupabaseClient;restaurants:Restaurant[];reload:()=>Promise<void>};
export function PlatformPage({page,db,restaurants,reload}:PageProps&{page:string}){
  if(page==='restaurants')return <Platform db={db} restaurants={restaurants} reload={reload}/>;
  if(page==='platform-overview')return <PlatformOverview db={db}/>;
  if(page==='users')return <PlatformUsers db={db} restaurants={restaurants}/>;
  if(['monthly','receipts','dues','financial-reports'].includes(page))return <PlatformFinance db={db} initial={page}/>;
  if(page==='support')return <PlatformSupport db={db} restaurants={restaurants}/>;
  if(page==='audit')return <PlatformAudit db={db} restaurants={restaurants}/>;
  if(page==='installation')return <PlatformInstallation restaurants={restaurants}/>;
  if(page==='health'||page==='settings')return <PlatformHealth db={db} page={page}/>;
  return <PlatformOverview db={db}/>;
}

