import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './Design';

export function BottomSheet({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>{if(element?.open)element.close();};
  },[]);
  return <dialog ref={dialog} className="operation-sheet" aria-labelledby={titleId} onCancel={event=>{event.preventDefault();onClose();}}>
    <div className="operation-sheet-heading"><h3 id={titleId}>{title}</h3><button type="button" className="icon-button" aria-label="Fechar painel" onClick={onClose}><Icon name="close"/></button></div>
    <div className="operation-sheet-content">{children}</div>
  </dialog>;
}
