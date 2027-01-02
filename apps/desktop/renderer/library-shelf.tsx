import { useEffect, useRef, useState } from "react";
import type { ShelfRow } from "../../../packages/motion/shelf";
import { onApp } from "./app-events";
import { errorText } from "./library-visuals";

type Got={id:string;digest?:string};
/** The online list and its downloads. Leaving the Library stops an unfinished download. */
export function useShelf(workspace:string,generation:number) {
  const [items,setItems]=useState<ShelfRow[]|null>(null),[offline,setOffline]=useState(false),[error,setError]=useState("");
  const [getting,setGetting]=useState<Record<string,{request:string;done:number}>>({}),[failed,setFailed]=useState<{id:string;text:string}|null>(null);
  const [attempt,setAttempt]=useState(0),jobs=useRef(new Map<string,{request:string;result:Promise<Got|undefined>}>());
  useEffect(()=>{
    let live=true,refreshed=false;setError("");
    if (!attempt && !generation) {
      window.nami.call("communityShelf",{cached:true}).then(v=>{
        if (live && !refreshed && v) setItems(v.items);
      }).catch(()=>{}); // A cold or invalid cache still has the normal request.
    }
    window.nami.call("communityShelf",{fresh:attempt>0}).then((v:{items:ShelfRow[];offline:boolean})=>{if(live){refreshed=true;setItems(v.items);setOffline(v.offline);}})
      .catch(e=>{if(live)setError(errorText(e));});
    return ()=>{live=false;};
  },[workspace,generation,attempt]);
  useEffect(()=>{
    const stop=onApp((e:any)=>{
      if(e?.type!=="communityProgress")return;
      setGetting(all=>{
        const id=Object.keys(all).find(k=>all[k].request===e.requestId);
        // One percent at a time is enough to see it move.
        return !id||e.done<1&&e.done-all[id].done<.01?all:{...all,[id]:{...all[id],done:e.done}};
      });
    });
    return ()=>{stop();for(const {request} of jobs.current.values())void window.nami.call("communityCancel",{requestId:request});jobs.current.clear();};
  },[]);
  function drop(id:string){jobs.current.delete(id);setGetting(all=>{const {[id]:_,...rest}=all;return rest;});}
  /** The library id and digest once it is on this computer, or nothing when it was stopped or failed. A second call joins the first. */
  function get(item:ShelfRow):Promise<Got|undefined> {
    const busy=jobs.current.get(item.id);
    if(busy)return busy.result;
    const request=crypto.randomUUID(),mine=()=>jobs.current.get(item.id)?.request===request;
    setFailed(null);setGetting(all=>({...all,[item.id]:{request,done:0}}));
    const result=(async()=>{
      try{
        const {itemId,digest}=await window.nami.call("communityGet",{id:item.id,pack:item.pack,requestId:request});
        return mine()?{id:itemId,digest}:undefined;
      }catch(e){if(mine())setFailed({id:item.id,text:errorText(e)});if(/just updated/.test(errorText(e)))setAttempt(v=>v+1);}
      finally{if(mine())drop(item.id);}
    })();
    jobs.current.set(item.id,{request,result});
    return result;
  }
  function cancel(id:string){const job=jobs.current.get(id);if(!job)return;void window.nami.call("communityCancel",{requestId:job.request});drop(id);}
  return {items,offline,error,getting,failed,get,cancel,retry:()=>setAttempt(v=>v+1)};
}
export type Shelf=ReturnType<typeof useShelf>;
