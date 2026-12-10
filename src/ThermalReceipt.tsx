import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './thermal-receipt.css';
import receiptStyles from './thermal-receipt.css?inline';

const paperKey=(restaurantId:string)=>'foodlive-thermal-paper/'+restaurantId;

export function ThermalReceipt({ children,restaurantId='plataforma',register,label }: { children: ReactNode;restaurantId?:string;register?:(id:string,failed:boolean)=>Promise<boolean>;label?:string }) {
  const receipt = useRef<HTMLDivElement>(null);
  const printFrame = useRef<HTMLIFrameElement | null>(null);
  const [paper, setPaper] = useState(() => {
    try{return localStorage.getItem(paperKey(restaurantId))==='58'?'58':'80';}catch{return '80';}
  });
  const [error, setError] = useState('');
  const [busy,setBusy]=useState(false);
  const printing=useRef(false);
  useEffect(() => () => { printFrame.current?.remove(); }, []);

  async function print() {
    if (!receipt.current||printing.current)return;
    printing.current=true;setBusy(true);
    setError('');
    const attempt=crypto.randomUUID();
    printFrame.current?.remove();
    const frame = document.createElement('iframe');
    frame.title = 'Impressão do comprovante';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;bottom:0;right:0';
    document.body.append(frame);
    printFrame.current = frame;

    let registered=false;
    try {
      const secondCopy=register?await register(attempt,false):false;
      registered=!!register;
      const target = frame.contentDocument;
      const printer = frame.contentWindow;
      if (!target || !printer || !receipt.current) throw new Error();
      target.title = 'FoodLive · Comprovante não fiscal';
      target.documentElement.lang = 'pt-BR';
      const style = target.createElement('style');
      style.textContent = `${receiptStyles}
        @page {margin:0}
        body {margin:0;width:${paper === '58' ? 48 : 72}mm}
        .thermal-receipt {max-width:none;margin:0;border:0;border-radius:0;padding:1.5mm;font:8.5pt/1.3 Arial,sans-serif}
        .thermal-receipt-brand {font-size:18pt}`;
      target.head.append(style);
      const printed = target.importNode(receipt.current, true);
      if(secondCopy){
        const copy=target.createElement('p');
        copy.className='thermal-receipt-copy';
        copy.textContent='SEGUNDA VIA';
        printed.prepend(copy);
      }
      target.body.append(printed);
      printer.addEventListener('afterprint', () => frame.remove(), { once: true });
      printer.print();
    } catch {
      frame.remove();
      if(registered)await register?.(attempt,true).catch(()=>undefined);
      setError(registered||!register?'Não foi possível abrir a impressão neste computador.':'Não foi possível registrar a impressão. Confira a conexão e a permissão do caixa.');
    } finally {
      printing.current=false;setBusy(false);
    }
  }

  return <details className="receipt"><summary>{label??(register?'Comprovante não fiscal':'Impressão de teste')}</summary>
    <div className="thermal-receipt" ref={receipt}>
      <div className="thermal-receipt-brand">Food<span>Live</span></div>
      {children}
    </div>
    <div className="operation-actions">
      <label>Papel térmico<select value={paper} onChange={event => {
        setPaper(event.target.value);
        try{localStorage.setItem(paperKey(restaurantId), event.target.value);}catch{setError('A preferência será usada apenas nesta tela.');}
      }}><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
      <button type="button" className="ghost" disabled={busy} onClick={()=>void print()}>{busy?'Preparando…':register?'Imprimir comprovante':'Imprimir teste'}</button>
    </div>
    {error&&<p role="alert" className="notice">{error}</p>}
  </details>;
}
