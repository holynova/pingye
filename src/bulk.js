// Keep large imports out of the small localStorage draft. Older inline uploads still load.
let photoDatabase;
function openPhotoDatabase() {
  if (!photoDatabase) photoDatabase=new Promise((resolve,reject)=>{
    const request=indexedDB.open('pingye-media',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('photos');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  }).catch(error=>{photoDatabase=null;throw error;});
  return photoDatabase;
}

async function readPhoto(key) {
  const db=await openPhotoDatabase();
  return new Promise((resolve,reject)=>{
    const request=db.transaction('photos').objectStore('photos').get(key);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

async function storeImportPhotos(cards) {
  const uploads=cards.filter(card=>card.upload);
  if (!uploads.length) return;
  const db=await openPhotoDatabase();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('photos','readwrite');
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
    tx.onerror=()=>reject(tx.error);
    for (const card of uploads) tx.objectStore('photos').put(card.upload,card.image);
  });
  for (const card of uploads) {
    card.storedImage=true;
    delete card.upload;
  }
}

const bulkDemos=[
  {name:'公司简介',text:'OpenAI 成立于 2015 年，是一家人工智能研究与部署公司。使命是让通用人工智能惠及全人类。2022 年推出 ChatGPT。官网是 https://openai.com/about/'},
  {name:'模型参数',text:'模型：Claude Opus 5.5  开发者：Anthropic  上下文：1M tokens  最大输出：128K tokens\n能力：编程、工具调用、多语言\n模型 ID：claude-opus-5-5'},
  {name:'图文行程',text:'标题：上海周末漫步\n行程：2 天\n路线：外滩 → 武康路\n从江边出发，走进梧桐树下的街区。',images:[['shanghai-bund','外滩'],['shanghai-wukang','武康大楼']]},
  {name:'收件信息',text:'林禾，138****0000，浙江省杭州市西湖区示例路 18 号 2 楼'}
];

function makeImportCard(type,title,subtitle='',extra={}) {
  return {type,title:title.trim(),subtitle:subtitle.trim(),tone:kinds[type].tone,...extra};
}

function deliveryCards(line) {
  const phone=line.match(/(?<![\d*])1[3-9][\d*]{9}(?![\d*])/);
  if (!phone) return null;
  const addressSignal=/[省市区县].*(?:路|街|号|村|镇|室|楼)/;
  if (!addressSignal.test(line)) return null;
  const clean=part=>part.replace(/(?:收件人|收货人|姓名|联系电话|手机号码?|电话|收件地址|收货地址|详细地址|地址)\s*[:：]?/g,' ').trim();
  const parts=line.replace(phone[0],'|').split(/[|,，;；\n]+/).map(clean).filter(Boolean);
  const at=parts.findIndex(part=>addressSignal.test(part));
  if (at<0) return null;
  let address=parts[at];
  const before=parts.slice(0,at);
  const after=parts.slice(at+1);
  // In copied shipping labels, the name may sit on either side of the address.
  const leading=address.match(/^([\p{Script=Han}·]{2,5})\s+(.+(?:省|市|区|县).*)$/u);
  if (leading) {before.push(leading[1]);address=leading[2];}
  const trailing=address.match(/^(.*(?:号|楼|室|路|村|街|单元).*?)\s+([\p{Script=Han}·]{2,4})$/u);
  if (trailing) {before.push(trailing[2]);address=trailing[1];}
  for (const part of after) {
    if (/^[\p{Script=Han}·]{2,4}$/u.test(part) && !before.length) before.push(part);
    else address+=' '+part;
  }
  const match=address.match(/^(.+?(?:区|县|旗))\s*(.+)$/);
  const name=before.join(' ');
  const cards=[];
  if (name) cards.push(makeImportCard('hero',name,'收件人'));
  cards.push(makeImportCard('quote',phone[0],'联系电话'));
  if (match) cards.push(makeImportCard('quote',match[1],'省市区'),makeImportCard('quote',match[2],'详细地址'));
  else cards.push(makeImportCard('quote',address,'收件地址'));
  return cards;
}

const metricValue=/^([+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:[MK](?=\s|$))?)\s*(%|％|年|月|天|小时|分钟|人|位|张|件|项|座|所|家|站|公里|米|万|亿|元|tokens?|GB|TB|MB|Hz|MP|km|kg)?$/i;
function fieldCard(label,value) {
  if (/^(?:https?:\/\/|www\.)/i.test(value)) return makeImportCard('link',value,label || '网址');
  if (/^(?:标题|主题|姓名|公司(?:名称)?|模型(?:名称)?|产品(?:名称)?|城市|名称)$/.test(label)) return makeImportCard('hero',value,label==='标题'?'':label);
  if (/^(?:标签|能力|技能|关键词|特色)$/.test(label)) return makeImportCard('tags',value,label);
  const metric=value.match(metricValue);
  if (metric && !/电话|手机|邮编|编号/.test(label)) return makeImportCard('metric',metric[1],label,{unit:metric[2]||''});
  return makeImportCard('quote',value,label);
}

function parseImportText(source,mode='smart') {
  if (mode!=='smart') {
    const separator=mode==='line'?/\n/:/\n\s*\n/;
    return source.replace(/\r\n?/g,'\n').split(separator).map(part=>part.trim()).filter(Boolean)
      .map(part=>makeImportCard('quote',part));
  }
  const cards=[];
  for (const paragraph of source.replace(/\r\n?/g,'\n').split(/\n\s*\n/)) {
    const delivery=paragraph.includes('\n')?null:deliveryCards(paragraph);
    if (delivery) { cards.push(...delivery); continue; }
    // Protect URLs before splitting prose or finding a field colon.
    const links=[];
    const protectedText=paragraph.replace(/(?:https?:\/\/|www\.)[^\s\u3000-\u303f\u4e00-\u9fff，；：！？、<>]+/gi,value=>{
      const tail=value.match(/[.,!?]+$/)?.[0]||'';
      links.push(tail?value.slice(0,-tail.length):value);
      return '\uE000'+(links.length-1)+'\uE001'+tail;
    });
    const restore=value=>value.replace(/\uE000(\d+)\uE001/g,(m,i)=>links[i]??m);
    const pieces=protectedText
      .replace(/[,，]\s*(?=[\p{L}][\p{L}\d ]{0,10}[:：])/gu,'\n')
      .replace(/\s+(?=[\p{Script=Han}][\p{Script=Han}\d]{0,8}(?: ID)?[:：])/gu,'\n')
      .split(/\n|[;；|｜。！？]|(?<=\w)[.!?]\s+(?=[A-Z])/u);
    for (const piece of pieces) {
      const raw=piece.trim().replace(/^[-*•]\s+|^\d+[.)、]\s+/,'');
      if (!raw) continue;
      const address=deliveryCards(restore(raw));
      if (address) { cards.push(...address); continue; }
      const field=raw.match(/^([^:：]{1,24})\s*[:：]\s*(.+)$/);
      if (field) { cards.push(fieldCard(field[1].trim(),restore(field[2].trim()))); continue; }
      const line=restore(raw);
      const founded=line.match(/^(.{1,48}?)\s*成立于\s*(\d{4})\s*年(?:[，,]\s*(?:是)?(.*))?$/);
      if (founded) {
        cards.push(makeImportCard('hero',founded[1],founded[3]||''),makeImportCard('metric',founded[2],'成立年份',{unit:'年'}));
        continue;
      }
      const intro=line.match(/^([\p{L}\d .·-]{1,34}?)\s*(?:是一(?:家|座|款|所|个|位|名)|专注于)(.+)$/u);
      if (intro) { cards.push(makeImportCard('hero',intro[1],intro[2])); continue; }
      const fact=line.match(/^(使命|愿景|官网|网址|官方网站|主要产品|开发者)(?:是|为|包括)\s*(.+)$/);
      if (fact) { cards.push(fieldCard(fact[1],fact[2])); continue; }
      const event=line.match(/^(\d{4})\s*年\s*(.+)$/);
      if (event) { cards.push(makeImportCard('metric',event[1],event[2],{unit:'年'})); continue; }
      const measured=line.match(/^(.{1,16}?)\s*(?:为|达|约|共|长达|高达)?\s*(\d+(?:\.\d+)?\s*(?:[MK]\s*tokens?|tokens?|天|人|件|站|小时|公里|GB|TB|MP|Hz|%))$/i);
      if (measured) { cards.push(fieldCard(measured[1].trim(),measured[2])); continue; }
      // Preserve surrounding words when a link is embedded in an ordinary sentence.
      for (const token of raw.split(/(\uE000\d+\uE001)/)) {
        if (token.trim()) cards.push(fieldCard('',restore(token.trim())));
      }
    }
  }
  return cards;
}

const bulkDialog=document.querySelector('.bulk-dialog');
const bulkText=bulkDialog.querySelector('textarea');
const bulkFiles=bulkDialog.querySelector('#bulk-files');
const bulkDrop=bulkDialog.querySelector('.bulk-files');
const bulkMode=bulkDialog.querySelector('.bulk-mode');
const bulkApply=bulkDialog.querySelector('.bulk-apply');
const bulkSplit=bulkDialog.querySelector('.bulk-split');
const bulkErrors=bulkDialog.querySelector('.bulk-errors');
let bulkSession;

function openBulk() {
  openAddMenu(false);
  bulkSession={images:[],exampleImages:[],excluded:new Set(),pending:0,applying:false,rows:[]};
  bulkMode.disabled=false;
  bulkDialog.querySelector('.bulk-body').inert=false;
  bulkMode.value='append';
  bulkSplit.value='smart';
  bulkText.value='';
  bulkErrors.textContent='';
  bulkDialog.showModal();
  renderBulk();
  if (innerWidth>600) bulkText.focus();
}

function bulkRows() {
  const counts=new Map();
  return [...parseImportText(bulkText.value,bulkSplit.value),...bulkSession.exampleImages,...bulkSession.images].map(card=>{
    const identity=JSON.stringify([card.type,card.title,card.subtitle,card.unit,card.image]);
    const occurrence=(counts.get(identity)||0)+1;
    counts.set(identity,occurrence);
    return {card,key:identity+occurrence};
  });
}

function bulkSelection() {
  return bulkSession.rows.filter(row=>!bulkSession.excluded.has(row.key)).map(row=>row.card);
}

function renderBulk() {
  bulkSession.rows=bulkRows();
  const selectedCards=bulkSelection();
  const count=selectedCards.length;
  const list=bulkDialog.querySelector('.bulk-list');
  bulkDialog.querySelector('.bulk-count').textContent='已选 '+count+' / '+bulkSession.rows.length+' 张卡片';
  list.innerHTML=bulkSession.rows.map(({card,key},i)=>{
    const photo=photos.get(card.image);
    const kind=card.type==='hero'?'标题':kinds[card.type].name;
    const caption=[card.subtitle,card.title+(card.unit?' '+card.unit:'')].filter(Boolean).join(' · ');
    return '<label class="bulk-row"><input type="checkbox" data-bulk-row="'+i+'" '+(bulkSession.excluded.has(key)?'':'checked')+'>'+
      '<span class="bulk-kind">'+kind+'</span>'+(photo?'<img alt="" src="'+escapeHTML(photo.src)+'">':'')+
      '<span class="bulk-text">'+escapeHTML(caption)+'</span></label>';
  }).join('');
  const preview=bulkDialog.querySelector('.bulk-preview');
  preview.replaceChildren();
  if (count) {
    const cards=bulkMode.value==='replace'?selectedCards:[...draft.cards,...selectedCards];
    // The preview shows the same layout and destination as the committed poster.
    const doc={...draft,cards};
    preview.append(posterCanvas(doc,.48));
    preview.firstChild.setAttribute('aria-label','导入后的画布预览');
  } else {
    const hint=document.createElement('span');
    hint.className='bulk-empty';
    hint.textContent='粘贴或选择素材，即可预览拆卡效果';
    preview.append(hint);
  }
  bulkApply.disabled=!count || bulkSession.pending>0 || bulkSession.applying;
  const verb=bulkMode.value==='replace'?'替换为':'添加';
  bulkApply.textContent=bulkSession.pending?'读取素材中…':bulkSession.applying?'正在保存…':verb+' '+count+' 张卡片';
}

const demoBar=bulkDialog.querySelector('.bulk-samples');
for (const demo of bulkDemos) {
  const button=document.createElement('button');
  button.type='button';
  button.textContent=demo.name;
  button.addEventListener('click',()=>{
    if (!bulkSession || bulkSession.applying) return;
    bulkSplit.value='smart';
    bulkText.value=demo.text;
    bulkSession.exampleImages=(demo.images||[]).map(([image,title])=>makeImportCard('image',title,'',{image}));
    renderBulk();
  });
  demoBar.append(button);
}

async function loadBulkFiles(files) {
  const session=bulkSession;
  if (!session || session.applying || !files.length) return;
  session.pending++;
  renderBulk();
  const failed=[];
  try {
    for (const file of files) {
      if (bulkSession!==session) break;
      try {
        if (/\.(txt|md)$/i.test(file.name) || /^text\/(plain|markdown)$/.test(file.type)) {
          const content=await file.text();
          if (bulkSession===session) bulkText.value=[bulkText.value,content].filter(Boolean).join('\n\n');
        } else if (/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type)) {
          const photo=await preparePhoto(file);
          if (bulkSession===session) session.images.push(makeImportCard('image',file.name.replace(/\.[^.]+$/,''),'',photo));
          else photos.delete(photo.image);
        } else failed.push(file.name);
      } catch {failed.push(file.name);}
    }
  } finally {
    session.pending--;
    if (bulkSession===session) {
      if (failed.length) bulkErrors.textContent='未能读取 '+failed.join('、');
      renderBulk();
    }
  }
}

bulkDrop.onclick=()=>bulkFiles.click();
bulkFiles.onchange=()=>{const files=[...bulkFiles.files];bulkFiles.value='';void loadBulkFiles(files);};
bulkDrop.ondragover=event=>{event.preventDefault();bulkDrop.classList.add('drag-over');};
bulkDrop.ondragleave=()=>bulkDrop.classList.remove('drag-over');
bulkDrop.ondrop=event=>{
  event.preventDefault();
  bulkDrop.classList.remove('drag-over');
  void loadBulkFiles([...event.dataTransfer.files]);
};
bulkText.addEventListener('paste',event=>{
  const files=[...event.clipboardData.files];
  if (files.length) void loadBulkFiles(files);
});
bulkText.oninput=renderBulk;
bulkMode.onchange=renderBulk;
bulkSplit.onchange=renderBulk;
bulkDialog.querySelector('.bulk-list').onchange=event=>{
  const index=Number(event.target.dataset.bulkRow);
  const key=bulkSession.rows[index].key;
  if (event.target.checked) bulkSession.excluded.delete(key);
  else bulkSession.excluded.add(key);
  renderBulk();
  bulkDialog.querySelector('[data-bulk-row="'+index+'"]')?.focus({preventScroll:true});
};

bulkApply.onclick=async ()=>{
  if (bulkApply.disabled) return;
  const session=bulkSession;
  const imported=bulkSelection().map(card=>({...card,id:'c-'+crypto.randomUUID()}));
  const replace=bulkMode.value==='replace';
  session.applying=true;
  bulkDialog.querySelector('.bulk-body').inert=true;
  bulkMode.disabled=true;
  renderBulk();
  try {
    await storeImportPhotos(imported);
    if (bulkSession!==session || !bulkDialog.open) return;
    change(()=>{
      draft.cards=replace?imported:[...draft.cards,...imported];
      selected=null;
    });
    session.keep=new Set(imported.map(card=>card.image));
    bulkDialog.close();
    notice('已导入 '+imported.length+' 张卡片，可一次撤销');
  } catch {
    if (bulkSession!==session) return;
    session.applying=false;
    bulkDialog.querySelector('.bulk-body').inert=false;
    bulkMode.disabled=false;
    bulkErrors.textContent='图片保存失败。请检查浏览器存储空间，或取消勾选部分图片后重试。';
    renderBulk();
  }
};
bulkDialog.querySelector('[data-bulk-close]').onclick=()=>bulkDialog.close();
bulkDialog.addEventListener('close',()=>{
  for (const card of bulkSession?.images||[]) if (!bulkSession.keep?.has(card.image)) photos.delete(card.image);
  bulkSession=null;
});
