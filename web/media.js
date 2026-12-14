// Voice detection and bitrate decisions written in Rust (dsp/lib.rs) and
// compiled to WebAssembly. The core serves the module; without it the page
// keeps the JavaScript version of the same rules.
export async function loadMedia(){
 if(globalThis.lumeMedia!==undefined)return globalThis.lumeMedia;
 globalThis.lumeMedia=null;
 try{
  const module=await WebAssembly.compileStreaming(fetch('/media.wasm'));
  const make=()=>new WebAssembly.Instance(module).exports;
  globalThis.lumeMedia={make,adapt:make().adapt};
 }catch{}
 return globalThis.lumeMedia;
}
