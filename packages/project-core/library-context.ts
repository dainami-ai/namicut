import { validateLessons, type StyleLesson } from "./style-lessons";

/** Project-owned library context. Source connections are never needed to read a pin. */
export type Requirement = {
  id: string; kind: "file" | "font" | "runtime" | "external" | "capability" | "other";
  label: string; required?: boolean; path?: string; provider?: string; runtime?: string;
};
export type GraphicDefault = { signature: string; parameters: Record<string, string | number | boolean> };
export type PackMember = {
  id: string; kind: "instruction" | "graphic" | "scene"; name: string; version: string;
  description: string; path: string; files: string[];
  provenance?: { author?: string; source?: string; license?: string };
};
export type GuidancePin = {
  pack?: { entry: string; members: PackMember[] };
  /** Local choices at selection time, separate from the immutable pack files. */
  graphicDefaults?: GraphicDefault[];
  lessons?: StyleLesson[];
  provenance?: {author?:string;source?:string;license?:string};
  ref: { collectionId: string; itemId: string; version: string; digest: string };
  name: string; path: string; guide: string; manifestHash: string;
  files: { path: string; hash: string; bytes: number; role: string }[];
  requirements?: Requirement[];
};
export type LibraryContext = { style?: GuidancePin; instructions?: GuidancePin[] };
const hash = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const guidanceRelative = (v: unknown): v is string => typeof v === "string" && !!v && v.length < 4000 && !v.startsWith("/") && !/[\\\x00-\x1f:]/.test(v) && v.split("/").every(p=>p && p!=="." && p!=="..");
export function validateRequirements(value: unknown): asserts value is Requirement[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 100) throw new Error("Requirements must be a list of up to 100 declarations");
  const ids=new Set<string>();
  for (const r of value) {
    if (!r || typeof r.id!=="string" || !r.id || r.id.length>100 || ids.has(r.id) || !["file","font","runtime","external","capability","other"].includes(r.kind) || typeof r.label!=="string" || !r.label || r.label.length>1000 || (r.required!==undefined&&typeof r.required!=="boolean") || (r.path!==undefined&&!guidanceRelative(r.path)) || [r.provider,r.runtime].some(v=>v!==undefined&&(typeof v!=="string"||v.length>200))) throw new Error("Invalid requirement declaration");
    ids.add(r.id);
  }
}
export function validateGraphicDefaults(values: unknown): asserts values is GraphicDefault[] {
  if (!Array.isArray(values) || values.length > 500 || values.some(v =>
    !v || !hash(v.signature) || !v.parameters || typeof v.parameters !== "object" || Array.isArray(v.parameters) ||
    Object.entries(v.parameters).some(([k, value]) => !/^(accent|size|style_[a-zA-Z0-9_-]+)$/.test(k) ||
      !(typeof value === "boolean" || typeof value === "string" && value.length <= 500 ||
        typeof value === "number" && Number.isFinite(value))))) throw new Error("Invalid graphic defaults");
}
function validatePin(p: GuidancePin) {
  if (p?.graphicDefaults !== undefined) validateGraphicDefaults(p.graphicDefaults);
  if (!p || !p.ref || typeof p.ref.collectionId!=="string" || typeof p.ref.itemId!=="string" || !/^\d+\.\d+\.\d+$/.test(p.ref.version) || !hash(p.ref.digest) || !hash(p.manifestHash) || typeof p.name!=="string" || !p.name || p.path!==`library-pins/${p.ref.digest}` || !guidanceRelative(p.guide) || !Array.isArray(p.files) || !p.files.length || p.files.length>1000) throw new Error("Invalid style pin or instruction pin");
  if(p.provenance&&(typeof p.provenance!=="object"||Array.isArray(p.provenance)||Object.entries(p.provenance).some(([k,v])=>!["author","source","license"].includes(k)||typeof v!=="string"||v.length>4000)))throw new Error("Invalid guidance attribution");
  const paths=new Set<string>();
  for(const f of p.files) {
    if(!guidanceRelative(f.path)||paths.has(f.path)||!hash(f.hash)||!Number.isSafeInteger(f.bytes)||f.bytes<0||typeof f.role!=="string")throw new Error("Invalid pinned guidance file");
    paths.add(f.path);
  }
  if(!paths.has(p.guide))throw new Error("Pinned guidance text is missing");
  if (p.pack !== undefined) {
    const members = p.pack?.members;
    if (!Array.isArray(members) || !members.length || members.length > 100) throw new Error("Invalid pack members");
    const ids = new Set<string>();
    for (const m of members) {
      if (!m || typeof m.id !== "string" || !/^[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]+$/.test(m.id) || ids.has(m.id) ||
          !["instruction","graphic","scene"].includes(m.kind) || typeof m.name !== "string" || typeof m.description !== "string" ||
          !/^\d+\.\d+\.\d+$/.test(m.version) || !Array.isArray(m.files) || m.files.length > 1000 || !m.files.includes(m.path) ||
          m.files.some(file => !guidanceRelative(file) || !paths.has("pack-items/" + file))) throw new Error("Invalid pinned pack member");
      ids.add(m.id);
    }
    if (!members.some(m => m.id === p.pack!.entry && m.kind === "instruction")) throw new Error("Missing pack entry instruction");
  }
  if (p.lessons !== undefined) validateLessons(p.lessons, p.pack?.members);
  validateRequirements(p.requirements);
}
export function validateLibraryContext(value: LibraryContext | undefined) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k=>!["style","instructions"].includes(k))) throw new Error("Invalid project library context");
  if(value.style!==undefined)validatePin(value.style);
  if(value.instructions!==undefined) {
    if(!Array.isArray(value.instructions)||value.instructions.length>50)throw new Error("Select up to 50 instructions");
    const keys=new Set<string>();
    for(const pin of value.instructions) {
      validatePin(pin);
      const key=JSON.stringify([pin.ref.collectionId,pin.ref.itemId]);
      if(keys.has(key))throw new Error("Duplicate selected instruction");
      keys.add(key);
    }
  }
}
