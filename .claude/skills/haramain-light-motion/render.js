// usage: node render.js <dir> [check times comma-separated]
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
(async()=>{const dir=path.resolve(process.argv[2]||'.');const b=await chromium.launch();
const pg=await b.newPage({viewport:{width:1080,height:1920}});
await pg.goto('file://'+dir+'/engine.html');await pg.evaluate(()=>document.fonts.ready);await pg.waitForTimeout(400);
const total=await pg.evaluate(()=>TOTAL);
if(process.argv[3]){for(const t of process.argv[3].split(',')){await pg.evaluate(t=>render(+t),t);await pg.screenshot({path:`${dir}/chk_${t}.png`});}await b.close();return;}
fs.rmSync(dir+'/frames',{recursive:true,force:true});fs.mkdirSync(dir+'/frames');
const N=Math.round(total*30);for(let i=0;i<N;i++){await pg.evaluate(t=>render(t),i/30);await pg.screenshot({path:`${dir}/frames/f${String(i).padStart(4,'0')}.jpg`,type:'jpeg',quality:90});}
await b.close();console.log('frames',N,'seconds',total);})();
