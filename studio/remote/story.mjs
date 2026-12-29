import {ask,validate} from '../creator/plan.mjs';
import {price} from './parameters.js';

function clean(s,length,required=false){
  if(typeof s!=='string'||s.trim().length>length||(required&&!s.trim()))throw Error('UI 请检查分镜必填项及字数');
  return s.trim();
}
export function validateStory(plan){
 if(plan.mode!=='clip')return validate(plan);
 if(!Array.isArray(plan.shots)||plan.shots.length<2||plan.shots.length>16)throw Error('UI 需要 2–16 个镜头');
 const shots=plan.shots.map(s=>{
   const duration=s.duration;
   if(!Number.isFinite(duration)||duration<.5||duration>plan.seconds||Math.abs(duration*10-Math.round(duration*10))>.001)throw Error('UI 每镜至少 0.5 秒，保留一位小数');
   return {duration,visual:clean(s.visual,300,true),camera:clean(s.camera||'',80),
     sound:clean(s.sound||'',100),speaker:clean(s.speaker||'',24),zh:clean(s.zh||'',120)};
 });
 if(Math.abs(shots.reduce((a,s)=>a+s.duration,0)-plan.seconds)>.001)throw Error('UI 镜头总时长应为 '+plan.seconds+' 秒');
 return {mode:'clip',topic:plan.topic,seconds:plan.seconds,title:clean(plan.title,30,true),copy:clean(plan.copy,700,true),shots};
}
export async function draftClip(topic,params){
 const {seconds,ratio}=params;
 const n=Math.max(2,Math.ceil(seconds/3));
 const reply=await ask(`你是短视频分镜导演。将用户创意拆成一条 ${seconds} 秒、画幅 ${ratio} 的原创视频，正好 ${n} 镜。主体、外观、空间和动作衔接保持一致。首镜呈现吸引力，末镜给出明确结果。严格保留用户的画面和声音要求。没有指定对话则不添加台词或旁白。用简体中文写画面和调度，原台词保留原语言。camera 写景别及运镜，visual 写可见主体、场景、光线与具体动作，sound 写环境声和音效，zh 只写实际说出的短句。不要配乐。只返回 JSON。
{"title":"30字以内","copy":"发布文案","shots":[{"duration":2,"visual":"","camera":"","sound":"","speaker":"","zh":""}]}
用户创意 ${JSON.stringify(topic)}`);
 let d;
 try{d=JSON.parse(reply.slice(reply.indexOf('{'),reply.lastIndexOf('}')+1))}
 catch{throw Error('UI 分镜格式不完整，请重新生成')}
 if(!Array.isArray(d?.shots)||d.shots.length<2||d.shots.length>Math.min(16,seconds*2))throw Error('UI 分镜数量与时长不符，请重试');
 const weights=d.shots.map(s=>Number(s.duration)>0?Number(s.duration):1);
 const sum=weights.reduce((a,b)=>a+b,0);
 let cursor=0,prev=0;
 d.shots.forEach((s,i)=>{
   cursor+=weights[i];
   const end=Math.round((seconds*10-5*weights.length)*cursor/sum);
   s.duration=(end-prev+5)/10;
   prev=end;
 });
 return validateStory({...d,mode:'clip',topic,seconds});
}
export function quote(item){
 const {kind,params,plan}=item;
 const runs=kind==='cards'?0:plan.mode==='sync'?2:1;
 return {runs,count:runs*(params.count||1),credits:runs*price(params)};
}
export function prompt(plan,lang='zh',params={}){
 const puff=plan.puff;
 let pos=0;
 const shots=plan.shots.map((s,index)=>{
   const start=pos;
   pos+=lang==='en'?s.enDuration:s.duration;
   const person=puff?(s.speaker==='爸爸'?'Dad, off camera, @Achird':'Puff the Bichon, @Leda'):s.speaker;
   const line=s[lang]?(person||'Voice')+' says “'+s[lang]+'”':'No speech.';
   return ['Shot '+(index+1)+' · '+start.toFixed(1)+'–'+pos.toFixed(1)+'s',s.camera,s.visual,s.sound,line].filter(Boolean).join(' | ');
 });
 return [
   puff?'Preserve the petite female white Bichon from the reference. Natural open eyes, soft brushed ears. Only Dad and Puff. Subtle believable speech movements. Speak only '+(lang==='en'?'English.':'Mandarin Chinese.'):
   'Follow this storyboard in order. Keep characters, objects, lighting and movement consistent.',
   (params.ratio||'9:16')+', '+plan.seconds+' seconds. No music, watermark or added captions.',
   ...shots
 ].join('\n');
}
export function reviewStory(item){
 const {plan,params}=item;
 const prompts=plan.mode==='cards'?[]:(plan.mode==='sync'?['zh','en']:['zh']).map(lang=>prompt(plan,lang,params));
 const warnings=[];
 plan.shots.forEach((s,k)=>{
   if(s.zh?.replace(/[\s，。？！、,?!.]/g,'').length>s.duration*5)warnings.push('第 '+(k+1)+' 镜台词较密，建议缩短或延长镜头');
   if(s.en?.split(/\s+/).length>s.enDuration*2.8)warnings.push('第 '+(k+1)+' 镜英文可能说不完');
 });
 if(item.kind==='clip'&&!item.hasFrame&&!item.character)warnings.push('当前未选参考图，主体外观将由模型决定');
 if(params.count>1)warnings.push('已选 '+params.count+' 条候选，会按每条视频计费');
 return {...quote(item),prompts,warnings};
}
export function framePrompt(item){
 const shot=item.plan.shots[0];
 return [item.plan.puff?'写实白色小比熊泡芙，保持参考图身份，双眼自然睁开。':'',item.params.ratio+' 单幅视频首帧，呈现动作起始瞬间。',shot.camera,shot.visual,'不加字幕、文字或水印。'].filter(Boolean).join('\n');
}
