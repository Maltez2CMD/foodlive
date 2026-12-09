export function csvCell(value:unknown){
  const text=String(value??'');
  const safe=typeof value==='string'&&/^[\s]*[=+@-]/.test(text)?"'"+text:text;
  return '"'+safe.replaceAll('"','""')+'"';
}
export function downloadCsv(rows:unknown[][],filename:string){
  const content=rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff'+content],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
