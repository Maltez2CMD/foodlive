function openLocal(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('gastroflow-operacao',1);
    request.onupgradeneeded = () => request.result.createObjectStore('dados');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readLocal<T>(key: string): Promise<T | undefined> {
  const db = await openLocal();
  try {
    return await new Promise((resolve,reject) => {
      const request = db.transaction('dados').objectStore('dados').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function writeLocal<T>(key: string,value: T): Promise<void> {
  const db = await openLocal();
  try {
    await new Promise<void>((resolve,reject) => {
      const transaction = db.transaction('dados','readwrite');
      transaction.objectStore('dados').put(value,key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function clearLocalAccess(userId:string,restaurantId?:string|null):Promise<void>{
  const db=await openLocal();
  try{
    await new Promise<void>((resolve,reject)=>{
      const transaction=db.transaction('dados','readwrite');
      const store=transaction.objectStore('dados');
      store.delete('acesso/'+userId);
      if(restaurantId){
        const prefix=restaurantId+'/'+userId;
        store.delete(prefix+'/cardapio');
        store.delete(prefix+'/fila');
      }
      transaction.oncomplete=()=>resolve();
      transaction.onabort=()=>reject(transaction.error);
      transaction.onerror=()=>reject(transaction.error);
    });
  }finally{db.close();}
}

export async function updateLocal<T>(key: string, update: (old: T|undefined)=>T): Promise<T> {
  const db=await openLocal();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const transaction=db.transaction('dados','readwrite');
      const store=transaction.objectStore('dados');
      const request=store.get(key);
      let next:T;
      request.onsuccess=()=>{
        try {next=update(request.result);store.put(next,key);}
        catch(error){transaction.abort();reject(error);}
      };
      transaction.oncomplete=()=>resolve(next);
      transaction.onabort=()=>reject(transaction.error);
      transaction.onerror=()=>reject(transaction.error);
    });
  } finally {db.close();}
}
