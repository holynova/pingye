// Keep the original image independent of the editable alpha mask and background.
const subjectDialog=document.querySelector('.subject-dialog');
const subjectCanvas=subjectDialog.querySelector('canvas');
const subjectStatus=subjectDialog.querySelector('.subject-status');
const foregroundCache=new WeakMap();
let subjectSession;

function sizedCanvas(width,height) {
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  return canvas;
}

function maskImage(image,mask) {
  const canvas=sizedCanvas(image.width,image.height);
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  ctx.globalCompositeOperation='destination-in';
  ctx.drawImage(mask,0,0,canvas.width,canvas.height);
  return canvas;
}

function activeForeground(card,image) {
  const settings=card.subject;
  if (!settings || settings.source!==card.image || settings.mode==='original') return null;
  const mask=photos.get(settings.mask);
  if (!mask) return null;
  if (!foregroundCache.has(image)) foregroundCache.set(image,new WeakMap());
  const layers=foregroundCache.get(image);
  if (!layers.has(mask)) layers.set(mask,maskImage(image,mask));
  return layers.get(mask);
}

function fillSubjectBackground(ctx,frame,settings) {
  let paint=settings.start;
  if (settings.mode==='gradient') {
    paint=ctx.createLinearGradient(0,frame.y,0,frame.y+frame.h);
    paint.addColorStop(0,settings.start);
    paint.addColorStop(1,settings.end);
  }
  ctx.fillStyle=paint;
  ctx.fillRect(frame.x,frame.y,frame.w,frame.h);
}

function renderSubject() {
  const s=subjectSession;
  if (!s) return;
  const ctx=subjectCanvas.getContext('2d');
  const {width:w,height:h}=subjectCanvas;
  ctx.clearRect(0,0,w,h);
  if (!s.ready || s.settings.mode==='original') {
    ctx.drawImage(s.image,0,0,w,h);
  } else {
    fillSubjectBackground(ctx,{x:0,y:0,w,h},s.settings);
    if (s.tool==='restore') {
      ctx.globalAlpha=.25;
      ctx.drawImage(s.image,0,0,w,h);
      ctx.globalAlpha=1;
    }
    const layer=s.layer.getContext('2d');
    layer.clearRect(0,0,w,h);
    layer.drawImage(s.image,0,0,w,h);
    layer.globalCompositeOperation='destination-in';
    layer.drawImage(s.mask,0,0,w,h);
    layer.globalCompositeOperation='source-over';
    ctx.drawImage(s.layer,0,0);
  }
  subjectDialog.querySelector('.subject-modes').disabled=!s.ready || s.saving;
  subjectDialog.querySelector('.subject-brush').disabled=!s.ready || s.saving || s.settings.mode==='original';
  subjectDialog.querySelector('[data-subject-apply]').disabled=!s.ready || s.saving;
  subjectCanvas.classList.toggle('brushing',s.ready && s.tool!=='view');
  for (const button of subjectDialog.querySelectorAll('[data-bg]')) button.setAttribute('aria-pressed',button.dataset.bg===s.settings.mode);
  for (const button of subjectDialog.querySelectorAll('[data-brush]')) button.setAttribute('aria-pressed',button.dataset.brush===s.tool);
  for (const input of subjectDialog.querySelectorAll('[data-color]')) {
    input.value=s.settings[input.dataset.color];
    input.parentElement.hidden=s.settings.mode==='original' || (input.dataset.color==='end' && s.settings.mode!=='gradient');
  }
  subjectDialog.querySelector('[type=range]').parentElement.hidden=s.tool==='view';
  subjectDialog.querySelector('[data-stroke-undo]').disabled=!s.history.length;
}

function startRecognition(s) {
  let worker;
  const retry=subjectDialog.querySelector('[data-subject-retry]');
  const finish=()=>{worker?.terminate();s.worker=null;};
  const fail=message=>{
    finish();
    if (subjectSession!==s) return;
    subjectStatus.textContent=message;
    retry.hidden=false;
  };
  retry.hidden=true;
  subjectStatus.textContent='正在加载本地抠图模型，首次约 15 MB…';
  try {
    const sample=sizedCanvas(320,320);
    const ctx=sample.getContext('2d');
    ctx.drawImage(s.image,0,0,320,320);
    const {data}=ctx.getImageData(0,0,320,320);
    worker=new Worker(new URL('subject/worker.mjs',document.baseURI),{type:'module'});
    s.worker=worker;
    worker.onerror=()=>fail('抠图组件未能加载，请检查连接后重试。');
    worker.onmessage=({data:result})=>{
      if (subjectSession!==s) {finish();return;}
      if (result.phase) {subjectStatus.textContent=result.phase;return;}
      if (result.error && !result.empty) {fail(result.error);return;}
      const maskPixels=ctx.createImageData(320,320);
      for (let i=0;i<320*320;i++) {
        const offset=i*4;
        maskPixels.data[offset]=maskPixels.data[offset+1]=maskPixels.data[offset+2]=255;
        maskPixels.data[offset+3]=result.alpha?.[i]??0;
      }
      ctx.putImageData(maskPixels,0,0);
      s.mask.getContext('2d').drawImage(sample,0,0,s.mask.width,s.mask.height);
      s.ready=true;
      s.tool=result.empty?'restore':'view';
      subjectStatus.textContent=result.error||'';
      finish();
      renderSubject();
    };
    worker.postMessage(data,[data.buffer]);
  } catch {fail('当前浏览器无法启动抠图组件，请重试或换用新版浏览器。');}
}

async function openSubject() {
  const card=cardById(selected);
  const image=photos.get(card?.image);
  if (!image || subjectDialog.open) return;
  const previous=card.subject?.source===card.image?card.subject:null;
  const scale=Math.min(1,800/Math.max(image.width,image.height));
  const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale));
  subjectCanvas.width=w;
  subjectCanvas.height=h;
  const s=subjectSession={id:card.id,document:activeDocument,source:card.image,image,mask:sizedCanvas(w,h),
    layer:sizedCanvas(w,h),settings:{mode:previous?.mode??'solid',start:previous?.start??'#e8ebe6',end:previous?.end??'#8caac6'},
    ready:false,history:[],tool:'view'};
  subjectDialog.querySelector('[data-subject-retry]').hidden=true;
  subjectStatus.textContent='';
  subjectDialog.showModal();
  renderSubject();
  if (previous?.mask) {
    const mask=await createImage(previous.mask,previous.mask);
    if (subjectSession!==s) return;
    if (mask) {
      s.mask.getContext('2d').drawImage(mask,0,0,w,h);
      s.ready=true;
      renderSubject();
      return;
    }
  }
  startRecognition(s);
}

subjectDialog.addEventListener('close',()=>{
  subjectSession?.worker?.terminate();
  subjectSession=null;
});
subjectDialog.addEventListener('click',async event=>{
  const button=event.target.closest('button'),s=subjectSession;
  if (!button || !s || button.disabled) return;
  if (button.hasAttribute('data-subject-close')) {subjectDialog.close();return;}
  if (button.hasAttribute('data-subject-retry')) {startRecognition(s);return;}
  if (button.dataset.bg) {
    s.settings.mode=button.dataset.bg;
    s.tool='view';
  } else if (button.dataset.brush) {
    s.tool=button.dataset.brush;
  } else if (button.hasAttribute('data-stroke-undo') && s.history.length) {
    s.mask.getContext('2d').putImageData(s.history.pop(),0,0);
  } else if (button.hasAttribute('data-subject-apply')) {
    s.saving=true;
    const settings={...s.settings};
    renderSubject();
    const mask=s.mask.toDataURL('image/png');
    const decoded=await createImage(mask,mask);
    if (s!==subjectSession || !subjectDialog.open) return;
    const card=cardById(s.id);
    if (!card || activeDocument!==s.document || card.image!==s.source) {subjectDialog.close();return;}
    if (!decoded) {
      s.saving=false;
      subjectStatus.textContent='蒙版保存失败，请重试。';
      renderSubject();
      return;
    }
    change(()=>{card.subject={...settings,mask,source:s.source};});
    subjectDialog.close();
    return;
  }
  renderSubject();
});
subjectDialog.addEventListener('input',event=>{
  if (!subjectSession || !event.target.dataset.color) return;
  subjectSession.settings[event.target.dataset.color]=event.target.value;
  renderSubject();
});

function brushPoint(event,first) {
  const s=subjectSession,rect=subjectCanvas.getBoundingClientRect();
  const ctx=s.mask.getContext('2d');
  const x=(event.clientX-rect.left)*s.mask.width/rect.width,y=(event.clientY-rect.top)*s.mask.height/rect.height;
  const radius=Number(subjectDialog.querySelector('[type=range]').value)*s.mask.width/(2*rect.width);
  const prior=first?{x,y}:s.last;
  ctx.save();
  ctx.globalCompositeOperation=s.tool==='erase'?'destination-out':'source-over';
  ctx.fillStyle=ctx.strokeStyle='#fff';
  ctx.lineWidth=radius*2;
  ctx.lineCap='round';
  ctx.beginPath();
  ctx.moveTo(prior.x,prior.y);ctx.lineTo(x,y);ctx.stroke();
  ctx.beginPath();ctx.arc(x,y,radius,0,2*Math.PI);ctx.fill();
  ctx.restore();
  s.last={x,y};
  renderSubject();
}
subjectCanvas.addEventListener('pointerdown',event=>{
  const s=subjectSession;
  if (!s?.ready || s.saving || s.tool==='view' || s.pointer!=null || event.button!==0) return;
  s.history.push(s.mask.getContext('2d').getImageData(0,0,s.mask.width,s.mask.height));
  if (s.history.length>8) s.history.shift();
  s.pointer=event.pointerId;
  subjectCanvas.setPointerCapture(event.pointerId);
  brushPoint(event,true);
});
subjectCanvas.addEventListener('pointermove',event=>{
  if (subjectSession?.pointer===event.pointerId) brushPoint(event,false);
});
subjectCanvas.addEventListener('lostpointercapture',()=>{if(subjectSession) subjectSession.pointer=null;});
