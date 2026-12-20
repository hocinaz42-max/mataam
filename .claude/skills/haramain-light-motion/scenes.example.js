const NOTES=[['citrus','الحمضيات','#F5A623','#FFE2B0',['lemon','orange']],['tobacco','التبغ','#9C6B3F','#EAD3BC',['leaf']],['lavender','الخزامى','#8A68C0','#E3D6F5',['petal']],['honey','العسل','#D8962A','#FBE2AE',['drop']],['vanilla','الفانيلا','#B8913F','#FFF3D6',['flower']]];
const heart=(at,style)=>`<svg class="icon" data-in="${at}" data-fx="pop" data-draw="${at}" style="${style}" width="150" height="150" viewBox="0 0 100 100"><rect x="5" y="5" width="90" height="90" rx="24" fill="#fff" stroke="#1F2B38" stroke-width="5"/><path d="M50 76 C22 58 20 42 31 34 C41 28 48 33 50 39 C52 33 59 28 69 34 C80 42 78 58 50 76Z" fill="none" stroke="#1F2B38" stroke-width="5" stroke-linejoin="round"/><path class="fillme" d="M50 76 C22 58 20 42 31 34 C41 28 48 33 50 39 C52 33 59 28 69 34 C80 42 78 58 50 76Z" fill="#4A9D82" opacity="0"/></svg>`;
// notes scene timing
const M0=2.5, MD=1.15;
const notesParts=[], notesWash=[[0,'#FFFFFF']], moms=[];
NOTES.forEach((n,i)=>{const s0=M0+i*MD, s1=s0+0.95, dx=(2-i)*170, dy=1385-870;
 notesWash.push([s0,n[3]]);
 n[4].forEach(t=>notesParts.push({type:t,mode:'burst',n:n[4].length>1?8:14,at:s0+0.1,x:540,y:870,size:95,speed:620,life:1.6}));
 moms.push(`<div class="mom" data-mom="${s0},${s1},${dx},${dy},${130/460}"><img src="img/${n[0]}.png"></div>`);
 moms.push(`<div class="ring" data-mom="${s0+0.15},${s1},0,0,1" style="border-color:${n[2]}"></div>`);
 moms.push(`<div class="mname" data-mom="${s0+0.1},${s1},0,0,1" style="color:${n[2]}">${n[1]}</div>`);
});
notesWash.push([M0+5*MD+0.2,'#FFFFFF']);
const slots=NOTES.map((n,i)=>`<div class="slot" style="left:${540+(2-i)*170-65}px"></div>`).join('');
const orbit=NOTES.map((n,i)=>`<div class="orb" data-orbit="${i},5,540,975,440,160,0.55,${0.4+i*0.15}"><img src="img/${n[0]}.png"><div class="ok" data-at="${2.2+i*0.4}">✓</div></div>`).join('');
window.SCENES=[
{label:'الأصلي',dur:6.5,title:'تحب عطر<br><span class="g">ناكسوس</span>؟',wash:[[0,'#FFF3D6']],
 parts:[{type:'flower',mode:'float',n:12,at:0.3,size:95,op:.95}],
 body:`<div class="prod"><div class="imgcard" data-in="0.5" data-fx="pop" data-float="8"><img src="img/naxos.jpg" style="height:640px"></div>
  <div class="label" data-in="1.5">Naxos — Xerjoff</div>${heart(2.3,'left:-30px;top:470px')}</div>
  <div class="pill" data-in="3.0" data-fx="pop">عطر إيطالي فاخر</div>`,
 cap:'تحب عطر ناكسوس من زيرجوف؟'},
{label:'النوتات',dur:M0+5*MD+0.9,title:'ما <span class="g">سرّ</span> رائحته؟',ts:0.3,wash:notesWash,parts:notesParts,
 body:'', over:slots+moms.join(''),
 cap:'حمضيات، تبغ، خزامى، عسل وفانيلا', capS:.06,capE:.6},
{label:'السعر',dur:6.5,title:'لكن <span class="o">سعره</span>؟',wash:[[0,'#FBE2AE']],
 parts:[{type:'drop',mode:'fall',n:16,at:0.2,size:75,speed:300,op:.9}],
 body:`<div class="card to" data-in="0.5" data-fx="pop"><div class="small">سعر ناكسوس الأصلي</div><div class="big o" data-count="48000" data-suf=" دج" data-in="1.0" data-cd="1.5">0 دج</div></div>
  <div class="pill ghost" data-in="2.6" data-fx="pop" style="font-size:46px;padding:20px 50px"><span class="mark gold" data-hl="3.1">ليس في متناول الجميع</span></div>`,
 cap:'لكن سعره 48 ألف دينار، ليس في متناول الجميع'},
{label:'البديل الأرخص',dur:7,title:'البديل <span class="g">الأرخص</span>',wash:[[0,'#EAD3BC']],
 parts:[{type:'leaf',mode:'fall',n:14,at:0.3,size:100,speed:170,op:.9}],
 body:`<div class="prod"><div class="imgcard" data-in="0.4" data-fx="sideR" data-d="0.9" data-float="8"><img src="img/king.jpg" style="height:780px;padding:0 40px"></div>
  <div class="label" data-in="1.4">King Tobacco — Laverne</div></div>
  <div class="pill" data-in="3.4" data-fx="pop" style="font-size:44px">بديل أرخص بنفس الطابع</div>`,
 over:`<div class="ab" data-in="2.2" data-fx="pop" style="left:40px;top:760px;text-align:center;width:260px"><div class="imgcard" style="padding:12px;border-radius:24px;display:inline-block"><img src="img/naxos.jpg" style="height:190px"></div><div class="pill ghost" style="font-size:23px;padding:8px 14px;margin-top:12px;display:inline-block;white-space:nowrap">مستوحى من ناكسوس</div></div>
  <svg class="icon" data-draw="2.6" style="left:260px;top:700px" width="170" height="120" viewBox="0 0 170 120"><path d="M10 100 Q 70 0 155 40" fill="none" stroke="#DBA545" stroke-width="7" stroke-linecap="round"/><polyline points="128,20 158,40 132,64" fill="none" stroke="#DBA545" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
 cap:'كينغ توباكو، بديل أرخص مستوحى من ناكسوس'},
{label:'النوتات',dur:7,title:'نفس <span class="g">النوتات</span>',wash:[[0,'#E3D6F5']],
 parts:[{type:'petal',mode:'fall',n:18,at:0.2,size:65,speed:220,op:.85}],
 body:'',
 over:`<div class="ab imgcard" style="left:${540-165}px;top:650px;z-index:10;padding:20px" data-in="0.2" data-fx="pop"><img src="img/king.jpg" style="height:640px;padding:0 30px"></div>${orbit}
  <div class="ab" style="left:90px;right:90px;top:1325px;z-index:30"><div class="card tg" data-in="4.4" data-fx="up" style="font-weight:800;font-size:54px"><span class="mark" data-hl="4.9">كلها في كينغ توباكو</span></div></div>`,
 cap:'نفس النوتات الخمس، كلها في كينغ توباكو'},
{label:'الثبات والفوحان',dur:7.5,title:'الثبات <span class="g">والفوحان</span>',wash:[[0,'#DCEFE6']],
 parts:[{type:'leaf',mode:'float',n:6,at:0.3,size:70,op:.6},{type:'drop',mode:'float',n:6,at:0.3,size:55,op:.6}],
 body:`<div style="position:relative;width:460px;height:600px;display:flex;align-items:center;justify-content:center">
   <div class="wave" data-wave="0.8,2.0,0"></div><div class="wave" data-wave="0.8,2.0,0.33"></div><div class="wave" data-wave="0.8,2.0,0.66"></div>
   <div class="imgcard" data-in="0.3" data-fx="pop" style="position:relative;padding:18px"><img src="img/king.jpg" style="height:530px;padding:0 26px"></div></div>
  <div class="meter" style="width:100%" data-in="1.4" data-fx="side"><svg width="120" height="120" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#fff" stroke="#1F2B38" stroke-width="6"/><g data-spin="0.8,240"><line x1="50" y1="50" x2="50" y2="18" stroke="#4A9D82" stroke-width="7" stroke-linecap="round"/></g><g data-spin="0.8,20"><line x1="50" y1="50" x2="72" y2="50" stroke="#1F2B38" stroke-width="7" stroke-linecap="round"/></g><circle cx="50" cy="50" r="6" fill="#1F2B38"/></svg><div class="bw"><div class="hd"><span>الثبات</span><span class="g">ثبات عالٍ</span></div><div class="track"><div class="fill" style="background:var(--green)" data-w="88" data-in="1.8" data-fd="1.3"></div></div></div></div>
  <div class="meter" style="width:100%" data-in="2.4" data-fx="side"><svg width="120" height="120" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="#fff" stroke="#1F2B38" stroke-width="6"/><path d="M30 62 Q40 50 30 38 M45 70 Q60 50 45 30 M60 76 Q80 50 60 24" fill="none" stroke="#4A9D82" stroke-width="6" stroke-linecap="round"/></svg><div class="bw"><div class="hd"><span>الفوحان</span><span class="g">فوحان قوي</span></div><div class="track"><div class="fill" style="background:var(--gold)" data-w="82" data-in="2.8" data-fd="1.3"></div></div></div></div>`,
 cap:'وفوق هذا: ثبات عالٍ وفوحان قوي'},
{label:'الفرق',dur:8.5,title:'أين <span class="g">الفرق</span>؟',wash:[[0,'#DDF0E7']],
 parts:[{type:'lemon',mode:'burst',n:8,at:3.0,x:540,y:1075,size:90,speed:650,life:1.8},{type:'orange',mode:'burst',n:7,at:3.05,x:540,y:1075,size:90,speed:650,life:1.8}],
 body:`<div class="cmp">
  <div class="bw" data-in="0.5" data-fx="side"><div class="hd"><span>ناكسوس <small>الأصلي</small></span><span class="o" data-count="48000" data-suf=" دج" data-in="0.9">0</span></div><div class="track"><div class="fill" style="background:var(--gold)" data-w="100" data-in="0.9" data-fd="1.4"></div></div></div>
  <div class="bw" data-in="1.2" data-fx="side"><div class="hd"><span>كينغ توباكو <small>عندنا</small></span><span class="g" data-count="12000" data-suf=" دج" data-in="1.6">0</span></div><div class="track"><div class="fill" style="background:var(--green)" data-w="25" data-in="1.6" data-fd="1.0"></div></div></div></div>
  <div class="pill goldp" data-in="2.9" data-fx="pop" style="font-size:52px;padding:18px 54px">وفّر <span data-count="36000" data-in="3.0" data-cd="1.0" data-suf=" دج">0</span></div>
  <div class="pill ghost" data-in="3.7" style="font-size:36px">التوصيل متوفر لكل الولايات</div>
  <div class="cta" data-in="4.4" data-fx="pop" data-pulse="5.2" data-shine="5.0"><span class="sh"></span>اطلبه الآن</div>`,
 over:`<svg class="trail" viewBox="0 0 1080 1920" width="1080" height="1920" data-path data-fly="5.4" data-fd="1.5"><path class="route" d="M 80 1900 Q 110 1520 330 1345" fill="none"/><g class="plane" opacity="0"><path d="M34 0 L-22 -20 L-10 0 L-22 20 Z" fill="#fff" stroke="#1F2B38" stroke-width="4" stroke-linejoin="round"/><line x1="-10" y1="0" x2="34" y2="0" stroke="#1F2B38" stroke-width="3"/></g></svg>`,
 cap:'وفّر 36 ألف دينار، اطلبه الآن', capS:.04,capE:.6}
];

const VOFF=[0, 0.29, 0.205, 0.17, 0.105, 0.1, 0.04];
const VD=[2.24, 5.83, 4.13, 4.45, 2.3, 2.73, 7.74], REAL=[2.53, 6.325, 4.505, 4.725, 2.505, 2.87, 8.68], CAPS=["تحب عطر ناكسوس من Xerjoff؟", "سره في نوتاته: حمضيات، تبغ، خزامى، عسل، وفانيلا", "لكن سعره 48 ألف دينار!", "الحل: King Tobacco من Laverne، بديل أرخص مستوحى منه", "نفس النوتات الخمس، كلها فيه", "وثباته عالٍ، وفوحانه قوي", "بـ12 ألف دينار فقط، وفّر 36 ألفاً. اطلبه الآن، والتوصيل لكل الولايات"];
SCENES.forEach((s,i)=>{s.speed=s.dur/REAL[i]; s.vd=VD[i]; s.cap=CAPS[i]; s.voff=VOFF[i];});
