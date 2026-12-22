/** Project-local SDR grades. Pin a compact 16³ RGB8 texture in the existing shader
 * record, so playback, undo and export never need access to an external LUT. */
export type Curves = Partial<Record<"master" | "red" | "green" | "blue", [number, number][]>>;
export const tablePrefix = "// namicut-rgb16:";
export const validTable = (value:unknown): value is string =>
  typeof value === "string" && value.length===16384 && /^[A-Za-z0-9+/]+$/.test(value);

export function readCube(text:string) {
  let n=0, count=0, values=new Float32Array();
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    const data=line.split("#")[0].trim();
    if (!data || /^TITLE\s/.test(data)) continue;
    const fields=data.split(/\s+/);
    if (fields[0]==="LUT_3D_SIZE") {
      if (n || fields.length!==2 || !Number.isInteger(+fields[1]) || +fields[1]<2 || +fields[1]>65)
        throw Error("Choose one 3D cube of size 2 to 65");
      n=+fields[1];
      values=new Float32Array(n*n*n*3);
      continue;
    }
    if (/^DOMAIN_(MIN|MAX)$/.test(fields[0])) {
      if (fields.length!==4 || fields.slice(1).some(v=>Number(v)!==(fields[0]==="DOMAIN_MIN"?0:1)))
        throw Error("Only SDR cube domains from 0 to 1 are supported");
      continue;
    }
    if (!n || fields.length!==3 || count>=values.length) throw Error("Invalid 3D cube row or size");
    for (const v of fields) {
      const x=Number(v);
      if (!Number.isFinite(x) || x<0 || x>1) throw Error("Cube RGB values must be between 0 and 1");
      values[count++]=x;
    }
  }
  if (!n || count!==values.length) throw Error("Incomplete 3D cube");
  const result=new Uint8Array(16**3*3);
  const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
  let out=0;
  for(let z=0;z<16;z++) for(let y=0;y<16;y++) for(let x=0;x<16;x++) {
    const [r,g,b]=[x,y,z].map(v=>v*(n-1)/15);
    const [i,j,k]=[r,g,b].map(v=>Math.min(n-2,Math.floor(v)));
    for(let c=0;c<3;c++) {
      const row=(v:number,w:number)=>{
        const index=3*(i+n*(v+n*w))+c;
        return lerp(values[index],values[index+3],r-i);
      };
      const plane=(w:number)=>lerp(row(j,w),row(j+1,w),g-j);
      result[out++]=Math.round(255*lerp(plane(k),plane(k+1),b-k));
    }
  }
  return btoa(String.fromCharCode(...result));
}

export function tableData(code:string) {
  if (!code.startsWith(tablePrefix)) return;
  const data=code.slice(tablePrefix.length,code.indexOf("\n"));
  if (!validTable(data)) throw Error("Damaged embedded LUT");
  return data;
}

export function gradeCode(base:string, curves?:Curves, cube?:string) {
  if (cube!==undefined) {
    if (curves!==undefined || !validTable(cube)) throw Error("Use a separate grade for the LUT");
    return tablePrefix+cube+"\nuniform highp sampler3D namiCube;\n"+base.replace("clamp(c, 0.0, 1.0)",
      "texture(namiCube,(clamp(c,0.,1.)*15.+.5)/16.).rgb");
  }
  if (curves===undefined) return base;
  const channels=["master","red","green","blue"] as const;
  if (!curves || !Object.keys(curves).length || Object.keys(curves).some(k=>!channels.some(c=>c===k)))
    throw Error("Choose master, red, green or blue curves");
  const num=(x:number)=>x.toFixed(6);
  let functions="", apply="c=clamp(c,0.,1.);";
  for(const key of channels) {
    const points=curves[key];
    if (points===undefined) continue;
    if (!Array.isArray(points) || points.length<2 || points.length>12 ||
        points.some((pt,i)=>!Array.isArray(pt) || pt.length!==2 || pt.some(v=>!Number.isFinite(v)||v<0||v>1) ||
          (i && pt[0]-points[i-1][0]<.001)) || points[0][0]!==0 || points.at(-1)![0]!==1)
      throw Error("Curve needs 2–12 [input,output] pairs in 0..1, ordered from input 0 to 1, spaced at least .001");
    functions+="float curve_"+key+"(float t){";
    for(let i=1;i<points.length;i++){
      const [a,v]=points[i-1], [b,w]=points[i];
      functions+="if(t<"+num(b)+")return mix("+num(v)+","+num(w)+",(t-"+num(a)+")/"+num(b-a)+");";
    }
    functions+="return "+num(points.at(-1)![1])+";}\n";
    for(const ch of key==="master"?"rgb":key[0]) apply+="c."+ch+"=curve_"+key+"(c."+ch+");";
  }
  return functions+base.replace("return vec4(mix",apply+"return vec4(mix");
}

// Also used inside the isolated export page. Keep self-contained.
export function uploadTable(gl:WebGL2RenderingContext, data:string) {
  const texture=gl.createTexture();
  if (!texture) throw Error("Unable to allocate grade table");
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  const raw=atob(data), bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,16,16,16,0,gl.RGB,gl.UNSIGNED_BYTE,bytes);
  gl.activeTexture(gl.TEXTURE0);
  return texture;
}
