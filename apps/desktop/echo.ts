/** Detect a single strong delayed copy, not diffuse room reverb. Input is a
 * bounded, mono 8 kHz excerpt. Differencing limits pitch and low-end bias. */
export function echoEstimate(samples:Float32Array) {
  const x=new Float32Array(samples.length);
  for(let i=2;i<x.length;i++) x[i]=samples[i]-2*samples[i-1]+samples[i-2];
  const max=Math.min(4000,Math.floor(x.length/4));
  function correlation(lag:number,stride:number) {
    let dot=0,left=0,right=0;
    for(let i=Math.max(max,lag);i<x.length;i+=stride){
      const a=x[i],b=x[i-lag];
      dot+=a*b; left+=a*a; right+=b*b;
    }
    return dot/Math.sqrt(left*right+1e-20);
  }
  let best=0,delay=0;
  const stride=Math.max(1,Math.floor(x.length/4096));
  for(let d=320;d<=max;d++) {
    const score=correlation(d,stride);
    if(score>best){best=score;delay=d;}
  }
  if(!delay) return;
  const score=correlation(delay,1);
  if(score<.16 || score>.49 || correlation(2*delay,1)>.12) return;
  return {delayMs:delay/8, gain:Math.min(.65,2*score/(1+Math.sqrt(1-4*score**2)))};
}

// (1 - az)(1 + a²z²)(1 + a⁴z⁴) cancels seven reflections of (1 + az).
export function echoFilter(delayMs:number,gain:number) {
  if (!Number.isFinite(delayMs) || delayMs<10 || delayMs>600 ||
      !Number.isFinite(gain) || gain<.05 || gain>.65) throw Error("Echo requires delayMs 10–600 and gain 0.05–0.65");
  return [1,2,4].map(n=>{
    const weight=n===1?-gain:gain**n;
    return `asplit=2[d${n}][w${n}];[w${n}]adelay=${Math.round(delayMs*48)*n}S:all=1,volume=${weight}[e${n}];[d${n}][e${n}]amix=inputs=2:duration=first:normalize=0`;
  }).join(",");
}
