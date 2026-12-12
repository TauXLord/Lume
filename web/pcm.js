// Drop the oldest samples if playback falls behind. Never accumulate unbounded PCM.
class Loopback extends AudioWorkletProcessor{
 constructor(){
  super();this.q=new Float32Array(16384);this.n=0;this.i=0;
  this.port.onmessage=({data})=>{
   for(const v of data){
    if(this.n===this.q.length){this.n-=2;this.i=(this.i+2)&16383}
    this.q[(this.i+this.n++)&16383]=Number.isFinite(v)?v:0;
   }
  };
 }
 process(_,outputs){
  const [a,b]=outputs[0];
  for(let j=0;j<a.length&&this.n>=2;j++){
   a[j]=this.q[this.i];b[j]=this.q[this.i+1];this.i=(this.i+2)&16383;this.n-=2;
  }
  return true;
 }
}
registerProcessor('lume-pcm',Loopback);
