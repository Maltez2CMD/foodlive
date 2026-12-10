import { useLayoutEffect, useState } from 'react';

export function useTheme() {
  const [theme,setTheme]=useState<'light'|'dark'>(()=>{
    try { return localStorage.getItem('foodlive-theme')==='dark'?'dark':'light'; }
    catch { return 'light'; }
  });
  useLayoutEffect(()=>{
    document.documentElement.dataset.theme=theme;
    const background=getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    if(background)document.querySelector('meta[name="theme-color"]')?.setAttribute('content',background);
    try { localStorage.setItem('foodlive-theme',theme); } catch { /* Theme remains available for this visit. */ }
  },[theme]);
  return {theme,toggleTheme:()=>setTheme(current=>current==='dark'?'light':'dark')};
}
