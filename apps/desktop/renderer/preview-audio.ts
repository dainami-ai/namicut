import type {AudioMedia} from "./playback-transport";
/** Ordinary sound keeps the native path. Gains above unity use a gain node, matching export. */
export class PreviewAudioPool {
  private context?:AudioContext;
  private nodes=new Map<HTMLAudioElement,{source:MediaElementAudioSourceNode;gain:GainNode}>();
  create(src:string):AudioMedia {
    const audio=document.createElement("audio") as HTMLAudioElement & AudioMedia;
    audio.crossOrigin="anonymous";audio.preload="auto";audio.src=src;
    audio.setGain=value=>{
      let nodes=this.nodes.get(audio);
      if(!nodes&&value>1){
        const context=this.context ||= new AudioContext();
        const source=context.createMediaElementSource(audio),gain=context.createGain();
        source.connect(gain);gain.connect(context.destination);nodes={source,gain};this.nodes.set(audio,nodes);
      }
      if(nodes){audio.volume=1;nodes.gain.gain.value=value;if(this.context?.state==="suspended")void this.context.resume();}
      else audio.volume=Math.min(1,value);
    };
    return audio;
  }
  release(media:AudioMedia){
    const audio=media as HTMLAudioElement,nodes=this.nodes.get(audio);
    audio.pause();audio.removeAttribute("src");audio.load();
    nodes?.source.disconnect();nodes?.gain.disconnect();this.nodes.delete(audio);
  }
  dispose(){for(const audio of this.nodes.keys())this.release(audio);void this.context?.close();this.context=undefined;}
}
