/**
 * Cuts the recorded gunfire into one small file, public/audio/guns.ogg, and writes where each clip
 * is to src/audio/gunSprite.ts. Sources: the Freesound clips listed in public/audio/CREDITS.md,
 * saved as <id>.ogg in one folder. Needs ffmpeg.
 *
 *   node scripts/sounds/build-guns.mjs <folder with the recordings>
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.argv[2], SR = 48000;
if (!DIR) throw new Error('usage: build-guns.mjs <folder with the recordings>');
const load = (n) => {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(DIR, n + '.ogg'), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const R={};const rec=(n)=>R[n]??=load(n);
const out=[];const table={};let at=0;const PAD=.04;
const cut=(n,t0,len,o={})=>{const x=rec(n),N=Math.round(len*SR),a=new Float32Array(N),s=Math.round(t0*SR);for(let i=0;i<N;i++)a[i]=(x[s+i]??0);
  // Onset: slide so the attack starts 1.5 ms in.
  if(!o.raw){let pk=0;const w=Math.round((o.seek??.03)*SR);for(let i=0;i<w;i++)pk=Math.max(pk,Math.abs(a[i]));let k=0;while(k<w&&Math.abs(a[k])<pk*.18)k++;const sh=Math.max(0,k-72);if(sh)for(let i=0;i<N;i++)a[i]=(x[s+sh+i]??0);}
  if(o.hp){let p=0,y=0;const k=Math.exp(-2*Math.PI*o.hp/SR);for(let i=0;i<N;i++){const v=a[i];y=k*(y+v-p);p=v;a[i]=y}}
  if(o.decay)for(let i=0;i<N;i++){const t=i/SR-(o.hold??0);if(t>0)a[i]*=Math.exp(-t/o.decay)}
  const fi=Math.round(.0008*SR),fo=Math.round((o.fade??len*.35)*SR);for(let i=0;i<fi;i++)a[i]*=i/fi;for(let i=0;i<fo;i++)a[N-1-i]*=Math.sin(i/fo*Math.PI/2)**2;return a};
/** Adds a falling low thump (Hz a→b) under a recording: small speakers and phone mics lose it. */
const thump=(a,f0,f1,tf,amp,dec)=>{let ph=0;for(let i=0;i<a.length;i++){const t=i/SR;ph+=2*Math.PI*(f1+(f0-f1)*Math.exp(-t/tf))/SR;a[i]+=Math.sin(ph)*amp*Math.exp(-t/dec)*Math.min(1,t/.0015)}return a};
const sat=(a,k)=>{for(let i=0;i<a.length;i++)a[i]=Math.tanh(a[i]*k)/Math.tanh(k);return a};
const put=(name,a,peak=.89)=>{let m=0;for(const v of a)m=Math.max(m,Math.abs(v));for(let i=0;i<a.length;i++)a[i]*=peak/m;out.push(a,new Float32Array(Math.round(PAD*SR)));table[name]=[+(at/SR).toFixed(4),+(a.length/SR).toFixed(3)];at+=a.length+Math.round(PAD*SR)};
let seed=7;const rnd=()=>((seed=(seed*16807)%2147483647)/2147483647)*2-1;
// .50 cal: three rounds that end a burst, so each has its own real tail.
[['hmg1',.445],['hmg2',1.725],['hmg3',3.215]].forEach(([k,t],i)=>put(k,sat(thump(cut('239138',t,[.62,.7,.46][i],{seek:.04,hold:.12,decay:.22}),120,48,.03,.55,.07),1.25)));
// Pistols and the katta.
[['pistol1',.27],['pistol2',3.52],['pistol3',27.19]].forEach(([k,t])=>put(k,sat(cut('377786',t,.6,{seek:.05,hold:.1,decay:.2}),1.3)));
put('katta',sat(thump(cut('683175',.07,1.1,{seek:.05,hold:.3,decay:.4}),110,55,.03,.4,.08),1.2));
// Tank gun, a blast with its debris, a missile leaving.
put('cannon1',sat(thump(cut('239135',3.46,2.9,{seek:.06,hold:.35,decay:.9}),70,28,.07,.8,.32),1.3));
put('cannon2',sat(thump(cut('239135',8.57,2.35,{seek:.06,hold:.35,decay:.8}),66,27,.07,.8,.32),1.3));
put('boom',sat(thump(cut('165808',2.12,4.6,{seek:.12}),62,24,.1,1,.5),1.5));
put('missile',sat(cut('184274',9.98,2.2,{seek:.08}),1.2));
// Ricochets, brass on concrete, a round going past, strikes.
[['148840',.42,.4],['148840',.84,.46],['148840',1.35,.42]].forEach(([n,t,l],i)=>put('ric'+(i+1),cut(n,t,l,{hp:500}),.7));
[[2.32,.5],[4.08,.36],[9.93,.45],[10.43,.6]].forEach(([t,l],i)=>put('brass'+(i+1),cut('210102',t,l,{hp:900}),.6));
put('whip',cut('855248',0,.079,{raw:1,fade:.02}),.8);
[[.46,.32],[1.43,.19],[3.19,.4],[5.52,.4],[6.78,.3]].forEach(([t,l],i)=>put('dirt'+(i+1),sat(thump(cut('675944',t,l,{seek:.05,hold:.03,decay:.09}),170,60,.01,.22,.03),1.3),.8));
// A round through sheet metal: a hard tick and a few short, badly tuned rings.
[[830,1410,2370,3620],[640,1190,2010,4100],[990,1730,2890,3390]].forEach((fs_,i)=>{const N=Math.round(.26*SR),a=new Float32Array(N);let lp=0;for(let k=0;k<N;k++){const t=k/SR,n=rnd();lp+=(n-lp)*.35;let v=n*Math.exp(-t/.0016)*1.3+lp*Math.exp(-t/.014)*.9;fs_.forEach((f,j)=>v+=Math.sin(2*Math.PI*f*(1+.006*Math.sin(t*90))*t+j)*Math.exp(-t/[.05,.034,.022,.015][j])*[.36,.32,.26,.2][j]);v+=Math.sin(2*Math.PI*(95+70*Math.exp(-t/.01))*t)*Math.exp(-t/.03)*.7;a[k]=v*Math.min(1,t/.0004)*Math.min(1,(.26-t)/.05)}put('metal'+(i+1),sat(a,1.4),.8)});
const all=new Float32Array(at);let p=0;for(const a of out){all.set(a,p);p+=a.length}
const raw = Buffer.from(all.buffer), root = path.join(import.meta.dirname, '../..'), ogg = path.join(root, 'public/audio/guns.ogg');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'libvorbis', '-q:a', '3.5', '-ar', '44100', '-map_metadata', '-1', ogg], { input: raw });
const rows = Object.entries(table).map(([k, [a, b]]) => `${k}: [${a}, ${b}]`), lines = [];
while (rows.length) lines.push('  ' + rows.splice(0, 4).join(', ') + ',');
fs.writeFileSync(path.join(root, 'src/audio/gunSprite.ts'), `/** Where each clip is in public/audio/guns.ogg: [start, length] in seconds. Written by scripts/sounds/build-guns.mjs. */\nexport const GUN_CLIPS = {\n${lines.join('\n')}\n} satisfies Record<string, [number, number]>;\n`);
console.log(`${(at / SR).toFixed(1)} s, ${Math.round(fs.statSync(ogg).size / 1024)} KB`);
