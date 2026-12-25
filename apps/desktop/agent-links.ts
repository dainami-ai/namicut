import { randomInt, randomUUID, createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "../../packages/project-core/store";
import { projectRole } from "../../packages/mcp/roles";
import type { Approval, Pairings } from "./agent-pairing";

type Ask = {
  receipt:string; code:string; projectId:string; approvalId:string; version:number;
  expires:number; declined?:boolean;
};
const unavailable = { status:"unavailable" };
const prefix = "namicut://project/v1/";

// Profile-local references never contain access material. Requests and receipts
// are scoped to this enabled bridge and discarded on pause or restart.
export class AgentLinks {
  private readonly asks = new Map<string,Ask>();
  private readonly file:string;
  private writing=false;
  constructor(connection:string, workspace:string, private readonly notify:()=>void, private readonly now = Date.now) {
    this.file=path.join(path.dirname(connection),"agent-links",createHash("sha256").update(workspace).digest("hex")+".json");
  }
  private async links():Promise<Record<string,string>> {
    try {
      const data=JSON.parse(await fs.readFile(this.file,"utf8"));
      if (data.version!==1 || !data.links || typeof data.links!=="object" || Array.isArray(data.links)) throw Error("Invalid links");
      return data.links;
    } catch(e:any) {
      if(e.code==="ENOENT")return {};
      throw e;
    }
  }
  async link(id:string, reset=false) {
    if(this.writing)throw Error("Please retry the link change.");
    this.writing=true;
    try {
      const links=await this.links();
      const old=Object.keys(links).find(k=>links[k]===id);
      if(old && !reset)return old;
      if(old)delete links[old];
      const ref=prefix+randomUUID();
      if(!reset)links[ref]=id;
      await atomic(this.file,{version:1,links});
      if(reset)for(const [key,ask] of this.asks)if(ask.projectId===id)this.asks.delete(key);
      this.notify();
      return reset ? "" : ref;
    } finally {this.writing=false;}
  }
  private prune() {
    for(const [key,r] of this.asks)if(r.expires<=this.now())this.asks.delete(key);
  }
  // A direct share changes the version for the whole setup, but only
  // resolves the request for this video. Keep other codes and expiries.
  projectChanged(row:Approval, projectId:string) {
    this.prune();
    for (const [key, ask] of this.asks) {
      if (ask.approvalId !== row.id || ask.declined) continue;
      if (ask.projectId !== projectId) ask.version = row.policyVersion ?? 0;
      else if (!projectRole(row, projectId)) this.asks.delete(key);
    }
  }
  pending(rows:Approval[]) {
    this.prune();
    return [...this.asks.values()].filter(r=>!r.declined && rows.some(a=>a.id===r.approvalId &&
      (a.policyVersion??0)===r.version && !projectRole(a,r.projectId)));
  }
  async request(row:Approval, input:{link?:string;action?:string;receipt?:string},
    exists:(id:string)=>Promise<boolean>, check:()=>void) {
    const {action="resolve",link,receipt}=input;
    this.prune();
    const prior=receipt ? this.asks.get(receipt) : undefined;
    if(action==="status" ? !prior || prior.approvalId!==row.id || link!==undefined :
      receipt!==undefined || !link?.startsWith(prefix))return unavailable;
    const id=prior?.projectId ?? (await this.links())[link!];
    if(!id || !await exists(id))return unavailable;
    check();
    if(!prior && (await this.links())[link!]!==id)return unavailable;
    check();
    this.prune();
    if(prior && !this.asks.has(prior.receipt))return unavailable;
    const role=projectRole(row,id);
    if(role)return {status:"allowed",projectId:id,role};
    if(action==="resolve")return {status:"access_required"};
    let ask=prior ?? [...this.asks.values()].find(r=>r.projectId===id && r.approvalId===row.id);
    if(!ask && action==="request" && this.asks.size<32 && [...this.asks.values()].filter(a=>a.approvalId===row.id).length<5) {
      let code:string;
      do {code=String(randomInt(100000,1000000));}while([...this.asks.values()].some(r=>r.code===code));
      ask={receipt:randomUUID(),code,projectId:id,approvalId:row.id,version:row.policyVersion??0,expires:this.now()+600000};
      this.asks.set(ask.receipt,ask);
      this.notify();
    }
    if(!ask || ask.declined || ask.version!==(row.policyVersion??0))return unavailable;
    return {status:"pending",receipt:ask.receipt,code:ask.code,expires:ask.expires,
      next:"Compare the number in NamiCut under Share → Requests. Only the owner can approve."};
  }
  async decide(pairs:Pairings, receipt:string, projectId:string, role:unknown) {
    const ask=this.pending(pairs.reconcile()).find(r=>r.receipt===receipt && r.projectId===projectId);
    if(!ask || (role!=="viewer" && role!=="full" && role!=="decline"))throw Error("Request unavailable.");
    if(role==="decline")ask.declined=true;
    else await pairs.share(ask.approvalId,ask.version,ask.projectId,role);
    this.notify();
  }
}
