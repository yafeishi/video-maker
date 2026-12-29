import {ask,validate} from '../creator/plan.mjs';
import {price} from './parameters.js';
import {IMAGE_ENHANCE_OUTLINE,VIDEO_ENHANCE_OUTLINE} from './prompt-guide.js';

function clean(s,length,required=false){
  if(typeof s!=='string'||s.trim().length>length||(required&&!s.trim()))throw Error('UI 请检查分镜必填项及字数');
  return s.trim();
}
const PUFF_LOCK='写实白色小比熊泡芙，保持参考图身份，双眼自然睁开。';
const NO_TEXT_LOCK='不加字幕、文字或水印。';
const BAD_REPLY=/^(抱歉|对不起|好的|以下|提示词[:：]|作为AI|无法|不能|请提供)/;
export async function enhanceImagePrompt(rawPrompt,opts={}){
  const raw=typeof rawPrompt==='string'?rawPrompt.trim():'';
  if(!raw||process.env.STUDIO_DISABLE_PROMPT_ENHANCE==='1')return raw;
  const {hasRef=false,puff=false,isFirstFrame=false,ratio='9:16',askFn=ask,timeoutMs=15000}=opts;
  const longPrompt=raw.length>350;
  const lengthHint=longPrompt
    ?'用户原文已经较详细，请完整保留原文的所有关键细节，仅自然补全缺失的视觉维度，不要压缩删减。'
    :'只输出最终的一段简体中文生图提示词（'+(hasRef||puff?'60–240':'80–260')+'字），不要解释、不要引号、不要列表。';
  const instruction=hasRef||puff
    ? [
        '你是资深图像编辑提示词专家。用户提供了'+(puff?'泡芙（写实白色小比熊）定妆照参考图':'一张已有参考图')+'，并给出简短指令。',
        '请在严格保留参考图主体身份、外观特征以及用户未提及的所有构图、服装/毛发、姿态、光线与环境不变的前提下，仅把用户要求修改或新增的部分，按以下视觉维度展开写清：'+IMAGE_ENHANCE_OUTLINE+'。',
        '画幅 '+ratio+'。绝不覆盖用户原意，不添加夸张特效，不加字幕、文字或水印。'+lengthHint,
        '用户指令：'+JSON.stringify(raw),
      ].join('\n')
    : [
        '你是资深生图提示词专家。请按以下四维提示词体系，把用户的一句话创意无感补全成更稳定出片的生图提示词：'+IMAGE_ENHANCE_OUTLINE+'。',
        '规则：1. 先判断主体类型（人物/生物/物品）与画面语境，只补全用户没写但最影响出片稳定性的关键维度（时间氛围、主体细节与姿态、场景环境、光源与色调、景别/角度/构图、焦段与景深）。2. 严格保留用户已写的全部要求，绝不篡改或冲突。3. 保持自然克制，不乱加夸张特效；不加字幕、文字或水印。4. 画幅 '+ratio+'。',
        lengthHint,
        '用户创意：'+JSON.stringify(raw),
      ].join('\n');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const reply=await Promise.race([
      Promise.resolve().then(()=>askFn(instruction,{signal:controller.signal})),
      new Promise((_,reject)=>{controller.signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true});}),
    ]);
    if(typeof reply!=='string')return raw;
    const cleaned=reply
      .replace(/^```[a-zA-Z]*\s*/,'')
      .replace(/```\s*$/,'')
      .replace(/^[「“"']+|[」”"']+$/g,'')
      .replace(/\s*\n+\s*/g,' ')
      .trim();
    if(!cleaned||cleaned.length<4||cleaned.length>3500||BAD_REPLY.test(cleaned))return raw;
    if(longPrompt&&cleaned.length<raw.length*0.6)return raw;
    let finalPrompt=cleaned;
    if(puff&&(!finalPrompt.includes('泡芙')||!finalPrompt.includes('参考图'))){
      finalPrompt=PUFF_LOCK+finalPrompt;
    }
    if(isFirstFrame&&!finalPrompt.includes('首帧')){
      finalPrompt=ratio+' 单幅视频首帧，'+finalPrompt;
    }
    if((puff||isFirstFrame)&&!finalPrompt.includes('水印')){
      finalPrompt=finalPrompt.replace(/[。.]*$/,'。')+NO_TEXT_LOCK;
    }
    return finalPrompt;
  }catch{
    return raw;
  }finally{
    clearTimeout(timer);
  }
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
 const reply=await ask(`你是短视频分镜导演。将用户创意拆成一条 ${seconds} 秒、画幅 ${ratio} 的原创视频，正好 ${n} 镜。主体外观、空间关系、色温光源与动作衔接保持连贯。首镜呈现吸引力，末镜给出明确结果。严格保留用户的画面和声音要求。没有指定对话则不添加台词或旁白。用简体中文写画面和调度，原台词保留原语言。画面维度参考：${IMAGE_ENHANCE_OUTLINE}。动态维度参考：${VIDEO_ENHANCE_OUTLINE}。camera 写景别、拍摄角度与克制运镜（可含焦段/景深），visual 写可见主体细节、场景、时间光线与连续动作起止，sound 写环境声和音效，zh 只写实际说出的短句。不要配乐。只返回 JSON。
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
