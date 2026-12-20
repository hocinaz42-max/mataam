const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1920}});await p.goto('file://'+process.cwd()+'/engine.html');await p.waitForTimeout(500);
const ev=await p.evaluate(()=>{const out=[];built.forEach((b,i)=>{const T=x=>+(b.start+x/b.sp).toFixed(3);
 if(i>0)out.push(['whoosh',T(0)]);
 b.items.forEach(it=>{const fx=it.dataset.fx||'up';out.push([fx==='pop'||fx==='drop'?'pop':(fx==='sideR'?'swish':'soft'),T(+it.dataset.in)])});
 b.moms.forEach(m=>{if(m.classList.contains('mom'))out.push(['note',T(+m.dataset.mom.split(',')[0])])});
 b.counts.forEach(c=>out.push(['count',T(+c.dataset.in),(+c.dataset.cd||1.3)/b.sp]));
 b.el.querySelectorAll('.ok').forEach(o=>out.push(['ding',T(+o.dataset.at)]));
 b.flys.forEach(f=>out.push(['swish',T(+f.dataset.fly)])); if(i===built.length-1)out.push(['sparkle',T(3.05)]);});return {ev:out,total:TOTAL}});
require('fs').writeFileSync('events.json',JSON.stringify(ev));console.log(ev.total);await b.close()})();
