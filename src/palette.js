const paletteDialog=document.querySelector('.palette-dialog');
const sourceStrip=paletteDialog.querySelector('.palette-sources');
const paletteFile=paletteDialog.querySelector('[type=file]');
const paletteMessage=paletteDialog.querySelector('.palette-message');
let paletteSession;

function rgbHex(rgb) {
  return '#'+rgb.map(value=>Math.round(value).toString(16).padStart(2,'0')).join('');
}

function blendRgb(rgb,target,amount) {
  return rgb.map((v,i)=>Math.round(v+(target[i]-v)*amount));
}

function rgbDistance(a,b) {
  return .3*(a[0]-b[0])**2+.55*(a[1]-b[1])**2+.15*(a[2]-b[2])**2;
}

function extractColors(image) {
  const scale=Math.min(1,128/Math.max(image.width,image.height));
  const canvas=sizedCanvas(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const bins=new Map();
  for (let i=0;i<pixels.length;i+=4) {
    const weight=pixels[i+3]/255;
    if (weight<.06) continue;
    const key=(pixels[i]>>4)*256+(pixels[i+1]>>4)*16+(pixels[i+2]>>4);
    if (!bins.has(key)) bins.set(key,{sum:[0,0,0],weight:0});
    const bin=bins.get(key);
    bin.weight+=weight;
    for (let c=0;c<3;c++) bin.sum[c]+=pixels[i+c]*weight;
  }
  const samples=Array.from(bins.values(),b=>({rgb:b.sum.map(v=>v/b.weight),weight:b.weight})).sort((a,b)=>b.weight-a.weight);
  if (!samples.length) return [];
  // Weight common areas, while leaving room for a smaller, distinct accent.
  const centers=[samples[0].rgb];
  while (centers.length<5) {
    let best=null,score=0;
    for (const sample of samples) {
      const distance=Math.min(...centers.map(c=>rgbDistance(c,sample.rgb)));
      const priority=distance*Math.sqrt(sample.weight);
      if (distance>22**2 && priority>score) {best=sample;score=priority;}
    }
    if (!best) break;
    centers.push(best.rgb);
  }
  let groups;
  for (let pass=0;pass<5;pass++) {
    groups=centers.map(()=>({sum:[0,0,0],weight:0}));
    for (const s of samples) {
      let nearest=0,distance=Infinity;
      centers.forEach((center,i)=>{
        const d=rgbDistance(s.rgb,center);
        if (d<distance) {nearest=i;distance=d;}
      });
      const group=groups[nearest];
      group.weight+=s.weight;
      for (let c=0;c<3;c++) group.sum[c]+=s.rgb[c]*s.weight;
    }
    groups.forEach((g,i)=>{if (g.weight) centers[i]=g.sum.map(v=>v/g.weight);});
  }
  const total=samples.reduce((n,s)=>n+s.weight,0);
  return groups.map((g,i)=>({rgb:centers[i].map(Math.round),share:g.weight/total})).filter(g=>g.share>=.01).sort((a,b)=>b.share-a.share);
}

function recommendedAccent(colors) {
  let winner=0,best=-1;
  colors.forEach(({rgb,share},i)=>{
    const chroma=Math.max(...rgb)-Math.min(...rgb);
    const score=(12+chroma)*Math.sqrt(share);
    if (score>best) {best=score;winner=i;}
  });
  return winner;
}

function luminance(rgb) {
  return rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
}

function makePhotoPalette(colors,index,mode,name) {
  const light=[251,251,250],dark=[22,23,24];
  const primary=colors[index].rgb,base=colors[0].rgb;
  const companion=(colors.find(c=>rgbDistance(c.rgb,primary)>35**2)||colors[0]).rgb;
  const muted=(rgb,lightness)=>rgbHex(blendRgb(rgb,mode==='light'?light:dark,lightness));
  const paper=muted(base,mode==='light'?.96:.91);
  const background=muted(base,mode==='light'?.85:.95);
  const soft=muted(companion,mode==='light'?.73:.76);
  const ink=rgbHex(blendRgb(primary,dark,.76));
  const textColor=mode==='light'?'#222528':'#f6f5f2';
  // Choose the stronger contrast at the actual accent luminance.
  const l=luminance(primary);
  const nearBlack=[4,5,6],nearWhite=[255,255,254];
  const accentInk=(l+.05)/(luminance(nearBlack)+.05)>(luminance(nearWhite)+.05)/(l+.05)?nearBlack:nearWhite;
  return neutralPalette({name,bg:background,paper,soft,ink,inkText:'#f7f6f4',accent:rgbHex(primary),
    accentInk:rgbHex(accentInk),text:textColor,quiet:mode==='light'?'#45494b':'#dedfdf'});
}

function renderPhotoPalette() {
  const s=paletteSession;
  const source=s.sources[s.index];
  const colors=source?.colors||[];
  sourceStrip.replaceChildren(...s.sources.map((item,i)=>{
    const button=document.createElement('button');
    button.className='palette-source';
    button.dataset.paletteSource=i;
    button.setAttribute('aria-pressed',String(i===s.index));
    button.title=item.name;
    button.setAttribute('aria-label',item.name);
    const img=document.createElement('img');
    img.src=item.image.src;
    img.alt='';
    button.append(img);
    return button;
  }));
  const chips=paletteDialog.querySelector('.palette-chips');
  chips.replaceChildren(...colors.map(({rgb},i)=>{
    const button=document.createElement('button');
    button.className='palette-chip';
    button.dataset.paletteColor=i;
    button.setAttribute('aria-pressed',String(s.accent===i));
    const swatch=document.createElement('i');
    const hex=rgbHex(rgb);
    swatch.style.background=hex;
    button.append(swatch,hex.toUpperCase());
    return button;
  }));
  for (const button of paletteDialog.querySelectorAll('[data-palette-mode]')) {
    button.setAttribute('aria-pressed',String(s.mode===button.dataset.paletteMode));
    button.disabled=!colors.length;
  }
  const preview=paletteDialog.querySelector('.palette-preview');
  preview.replaceChildren();
  s.result=null;
  if (colors.length) {
    const name=source.name+' · '+(s.mode==='light'?'浅色':'深色');
    const palette=makePhotoPalette(colors,s.accent,s.mode,name);
    const key='photo-'+colors.map(c=>rgbHex(c.rgb).slice(1)).join('-')+'-'+s.accent+'-'+s.mode;
    s.result={key,palette};
    if (draft.cards.length) {
      const doc={...draft,photoPalettes:{[key]:palette},themeOverrides:{[current()]:key}};
      preview.append(posterCanvas(doc,.64));
    } else {
      for (const tone of ['bg','paper','soft','accent','ink']) {
        const swatch=document.createElement('i');
        swatch.style.background=palette[tone];
        preview.append(swatch);
      }
    }
  } else {
    preview.textContent=source?'图片没有可取样的可见颜色':'请选择一张参考图';
  }
  preview.classList.toggle('palette-stripes',!draft.cards.length && !!s.result);
  paletteDialog.querySelector('[data-palette-apply]').disabled=!s.result || s.loading;
}

function pickPaletteSource(index) {
  const s=paletteSession;
  s.index=index;
  const image=s.sources[index];
  paletteMessage.textContent='';
  if (image) {
    try {image.colors??=extractColors(image.image);}
    catch {image.colors=[];paletteMessage.textContent='图片无法读取，请重新选择。';}
  }
  s.accent=recommendedAccent(image?.colors||[]);
  renderPhotoPalette();
}

async function openPhotoPalette() {
  if (paletteDialog.open) return;
  const target=cardById(selected)?.image;
  const s=paletteSession={document:activeDocument,sources:[],index:-1,mode:'light',accent:0,request:0,temporary:[],loading:true};
  paletteDialog.querySelector('[data-palette-upload]').disabled=true;
  paletteDialog.showModal();
  paletteMessage.textContent='正在读取画布图片…';
  renderPhotoPalette();
  await restoreUploads(draft);
  if (s!==paletteSession || !paletteDialog.open || s.document!==activeDocument) return;
  const unique=new Set();
  paletteDialog.querySelector('[data-palette-upload]').disabled=false;
  // Prefer uploaded cards to bundled example photos.
  for (const card of [...draft.cards].sort((a,b)=>Number(!!(b.upload||b.storedImage))-Number(!!(a.upload||a.storedImage)))) {
    if (!card.image || unique.has(card.image) || !photos.has(card.image)) continue;
    unique.add(card.image);
    s.sources.push({id:card.image,image:photos.get(card.image),name:card.title||'图片'});
  }
  s.loading=false;
  pickPaletteSource(Math.max(0,s.sources.findIndex(item=>item.id===target)));
}

paletteDialog.addEventListener('click',event=>{
  const button=event.target.closest('button');
  const s=paletteSession;
  if (!button || !s || button.disabled) return;
  if (button.hasAttribute('data-palette-close')) paletteDialog.close();
  else if (button.hasAttribute('data-palette-upload')) paletteFile.click();
  else if (button.dataset.paletteSource!==undefined) {
    s.request++;s.loading=false;
    pickPaletteSource(Number(button.dataset.paletteSource));
    sourceStrip.children[s.index].focus({preventScroll:true});
  } else if (button.dataset.paletteColor!==undefined) {
    s.accent=Number(button.dataset.paletteColor);
    renderPhotoPalette();
    paletteDialog.querySelector('[data-palette-color="'+s.accent+'"]').focus({preventScroll:true});
  } else if (button.dataset.paletteMode) {
    s.mode=button.dataset.paletteMode;
    renderPhotoPalette();
  } else if (button.hasAttribute('data-palette-apply') && s.result && s.document===activeDocument) {
    const {key,palette}=s.result;
    change(()=>{
      draft.photoPalettes={...draft.photoPalettes,[key]:palette};
      draft.themeOverrides[current()]=key;
      selected=null;
    });
    paletteDialog.close();
    notice('图片配色已保存到当前稿件');
  }
});
paletteFile.addEventListener('change',async()=>{
  const file=paletteFile.files[0],s=paletteSession;
  paletteFile.value='';
  if (!file || !s) return;
  const seq=++s.request;
  s.loading=true;
  renderPhotoPalette();
  paletteMessage.textContent='正在读取参考图…';
  try {
    const photo=await preparePhoto(file);
    if (s!==paletteSession || seq!==s.request || !paletteDialog.open) {photos.delete(photo.image);return;}
    s.temporary.push(photo.image);
    s.sources.unshift({id:photo.image,image:photos.get(photo.image),name:file.name.replace(/\.[^.]+$/,'')||'参考图'});
    s.loading=false;
    pickPaletteSource(0);
  } catch {
    if (s!==paletteSession || seq!==s.request) return;
    s.loading=false;
    renderPhotoPalette();
    paletteMessage.textContent='这张参考图无法读取，请换一张。';
  }
});
paletteDialog.addEventListener('close',()=>{
  for (const key of paletteSession?.temporary||[]) photos.delete(key);
  paletteSession=null;
});
