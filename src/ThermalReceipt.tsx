import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

const paperPreference = 'foodlive-thermal-paper';

export function ThermalReceipt({ children }: { children: ReactNode }) {
  const receipt = useRef<HTMLDivElement>(null);
  const printFrame = useRef<HTMLIFrameElement | null>(null);
  const [paper, setPaper] = useState(() => localStorage.getItem(paperPreference) === '58' ? '58' : '80');
  const [error, setError] = useState('');
  useEffect(() => () => { printFrame.current?.remove(); }, []);

  function print() {
    if (!receipt.current) return;
    setError('');
    printFrame.current?.remove();
    const frame = document.createElement('iframe');
    frame.title = 'Impressão do comprovante';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;bottom:0;right:0';
    document.body.append(frame);
    printFrame.current = frame;

    try {
      const target = frame.contentDocument;
      const printer = frame.contentWindow;
      if (!target || !printer) throw new Error();
      target.title = 'FoodLive · Comprovante não fiscal';
      target.documentElement.lang = 'pt-BR';
      const style = target.createElement('style');
      style.textContent = `@page {margin:0} body { margin:0; padding:2mm; box-sizing:border-box;
        width:${paper === '58' ? 48 : 72}mm; color:#000; background:#fff; font:10pt/1.3 sans-serif; }
        h3 {font-size:12pt} h3,p { margin:0 0 2mm; overflow-wrap:anywhere; }
        .thermal-receipt-row { display:flex; justify-content:space-between; gap:2mm; break-inside:avoid; }
        .thermal-receipt-row span:last-child {white-space:nowrap} hr {border:0;border-top:1px dashed #000;}`;
      target.head.append(style);
      target.body.append(target.importNode(receipt.current, true));
      printer.addEventListener('afterprint', () => frame.remove(), { once: true });
      printer.print();
    } catch {
      frame.remove();
      setError('Não foi possível abrir a impressão. Confira se a impressora está instalada no computador do caixa.');
    }
  }

  return <details className="receipt"><summary>Comprovante não fiscal</summary>
    <div ref={receipt}>{children}</div>
    <div className="operation-actions">
      <label>Papel térmico<select value={paper} onChange={event => {
        setPaper(event.target.value);localStorage.setItem(paperPreference, event.target.value);
      }}><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
      <button type="button" className="ghost" onClick={print}>Imprimir comprovante</button>
    </div>
    {error&&<p role="alert" className="notice">{error}</p>}
  </details>;
}
