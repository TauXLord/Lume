// Browsers cannot report installed applications. Cancel on any sign that
// the OS took over, or if the visitor chooses a different action.
export function handoff({open,download,count,visible,schedule=setTimeout,cancel=clearTimeout}){
 let timer,remaining=6;
 function stop(){cancel(timer);timer=undefined;count(0)}
 function tick(){
  if(!visible())return stop();
  if(!remaining){stop();download();return}
  count(remaining--);
  timer=schedule(tick,1000);
 }
 function start(){
  stop();
  timer=schedule(()=>{
   if(!visible())return;
   remaining=6;
   tick();
   try{open()}catch{/* blocked protocol, keep the download fallback */}
  },400);
 }
 function retry(){stop();open()}
 return {start,stop,retry};
}
