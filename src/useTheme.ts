import { useLayoutEffect, useState } from 'react';

export function useTheme() {
  const [theme,setTheme]=useState<'light'|'dark'>(()=>{
    try { return localStorage.getItem('foodlive-theme')==='dark'?'dark':'light'; }
    catch { return 'light'; }
  });
  useLayoutEffect(()=>{
    document.documentElement.dataset.theme=theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#101010':'#f5f5f5');
    try { localStorage.setItem('foodlive-theme',theme); } catch { /* Theme remains available for this visit. */ }
  },[theme]);
  return {theme,toggleTheme:()=>setTheme(current=>current==='dark'?'light':'dark')};
}
