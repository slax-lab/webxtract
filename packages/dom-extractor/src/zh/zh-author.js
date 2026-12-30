const normalize = text => (text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
const names = values => [...new Set(values.flatMap(v=>v.replace(/^(?:by\s+|(?:撰文|作者|記者|记者|文)\s*[:：|｜]\s*)/i,'').split(separated)).map(normalize).filter(Boolean))].sort().join('|');

const date = /(?:19|20)\d{2}\s*[-./年]\s*\d{1,2}|\d+\s*(?:分钟|小时|天|周|個月|个月)前|\d{1,2}:\d\d/u;
const label = /(?:^|[\s（(【|｜])(?:本文|文章|原文|关于|原)?(?:作者|撰文|撰稿|供稿|文稿|执笔|執筆|通讯员|通訊員|记者|記者|特约记者|文图|图文|(?:文字|脚本|采写|採寫|文)(?=\s*[:：|｜/／])|(?:posted\s+)?by\b|author\b)\s*(?:是|为|[:：|｜/／])?\s*/iu;
const reporter = /(?:记者|記者|通讯员|通訊員)\s*[:：|｜]?\s*/u;
const end = /[。；;！!?？）)】\n]|\s+(?:发布|發佈|投稿|发表于|我要投稿|on\s|@\s|关注|閱讀|阅读|评论|\d{4}[-/年])|[，,\s|｜]*(?:来源|來源|时间|日期|摄影|編輯|编辑|责任编辑|审校|审核|校对|翻译|责编|責編|分类|發表時間)\s*[:：|｜]/iu;
const authorAttr = /author|byline|writer|posted-by|poster|contributor|user[-_]?name|nickname|signature|zuozhe/i;
const badRole = /编辑|編輯|责编|責編|摄影|校对|来源|來源|翻译|审核|責任編輯|审稿|记者站|主编|责任编辑|供图|校核|审校/u;
const separated = /[,，、;；&]|\s+and\s+/i;

export function candidates({blocks,meta,pctx,body,root},out){
  const groups=new Map(),base=names(out.authors),title=normalize(out.title),site=normalize(meta.ogSiteName);
  const visible=blocks.map((b,i)=>b.isHidden||!b.text.trim()?-1:i).filter(i=>i>=0);
  const heading=pctx.bestHeadingIdx??-1;
  const kept=new Set(out.bodyBlockIds),start=blocks.findIndex(b=>kept.has(b.blockId)),last=blocks.findLastIndex(b=>kept.has(b.blockId));
  const near=i=>i<0||start<0?999:Math.min(Math.abs(i-start),Math.abs(i-last));
  const fields=['baseline','meta','article','jsonld','person','org','twitter','direct','reporter','beforeDate','adjacent','anchor','attribute','suffix','profile','line'];
  function add(values,kind,i=-1){
    const list=[...new Set([values].flat().filter(Boolean).flatMap(v=>v.split(separated)).map(v=>v.trim().replace(/^[\s“”"'：:｜|/]+|[\s“”"'：:｜|/]+$/gu,'')).filter(Boolean))];
    if(!list.length||list.length>24||list.some(v=>v.length>55||!/\p{L}/u.test(v)||/https?:|[<>。！？；@]|\d{4}[-.年/]|编辑|责编|校对|来源|记者站|佚名|匿名|^admin$/i.test(v)))return;
    const id=names(list);if(!id)return;
    const item=groups.get(id)??{id,list,sources:new Set(),indices:new Set()};
    item.sources.add(kind);if(i>=0)item.indices.add(i);groups.set(id,item);
  }
  add(out.authors,'baseline');
  const citation=[];
  for(const a of meta.metaAuthors)if(!a.isUrl&&a.inHead){
    const value=a.value.replace(/[,，;；]?\s*\S+@\S+\.\S+$/u,'').trim();
    add(value,a.sourceKey.startsWith('twitter')?'twitter':a.sourceKey.startsWith('article')?'article':'meta');
    if(a.sourceKey==='citation_author')citation.push(value);
  }
  if(citation.length>1)add(citation,'article');
  for(const tag of root?.findAll('meta')??[]){
    if(/^citation_authors$/i.test(tag.attrs.name??'') && /[一-龥]/.test(tag.attrs.content))add(tag.attrs.content,'article');
  }
  for(const a of meta.jsonldArticles){
    if(!a.isArticleType)continue;
    const people=a.authors.filter(v=>v.entityType==='Person');
    add(a.authors.map(v=>v.name),'jsonld');add(people.map(v=>v.name),'person');add(a.authors.filter(v=>v.entityType==='Organization').map(v=>v.name),'org');
  }
  for(let j=0;j<visible.length;j++){
    const i=visible[j],b=blocks[i],t=b.text.trim();
    if(b.context.inNav||b.context.inCode||b.context.inButton||b.context.inFooter||b.context.chromeClassFlags.has('comment')||b.context.chromeClassFlags.has('related'))continue;
    const around=j<15||j>=visible.length-10||Math.abs(i-heading)<=6||near(i)<=5;
    const css=[b.element,...b.element.ancestors().slice(0,2)].map(a=>[a.attrs.class,a.attrs.id,a.attrs.itemprop].join(' ')).join(' ');
    const mark=t.match(label),rep=t.match(reporter);
    if(mark || rep){
      const m=mark??rep;
      const raw=t.slice(m.index+m[0].length).split(end)[0].split(/\s+[|｜]\s+|\s*(?:审核|校对|美编|供图|审稿|摄影)\s*[:：]/u)[0].trim();
      if(raw)add(raw,rep?'reporter':'direct',i);
      if(!raw&&t.length<15&&j+1<visible.length)add(blocks[visible[j+1]].text,'adjacent',visible[j+1]);
      if(rep){const name=t.slice(rep.index+rep[0].length).match(/^[一-龥·]{2,5}(?:[、\s][一-龥·]{2,5})*(?=[，,。\s）)】]|$)/u);if(name)add(name[0],'reporter',i)}
    }
    if(!around&&!mark&&!rep&&!authorAttr.test(css))continue;
    if(t.length<=140){
      const pos=t.search(date);
      if(pos>0)add(t.slice(0,pos).replace(/(?:\s*[|｜·@/\-]|发表于|发布于|發表於|發佈於|更新于|\(\d+\)|\s于)\s*$/u,''),'beforeDate',i);
      if(pos>=0&&/[·｜|]/.test(t.slice(pos)))add(t.slice(pos).split(/[·｜|]/).at(-1),'suffix',i);
      const ref=t.match(/^([一-龥]{2,4}(?:[,，、][一-龥]{2,4}){1,15})[.．].+[.．].+\d{4}[,，]/u);
      if(ref&&title.length>5&&normalize(t).includes(title))add(ref[1],'direct',i);
      if(/[/／｜|]\s*文$/u.test(t))add(t.replace(/[/／｜|]\s*文$/u,''),'suffix',i);
      if(authorAttr.test(css))add(t,'attribute',i);
      if(around&&t.length<=36&&!badRole.test(t))add(t,'line',i);
    }
    if(b.linkCount)for(const node of b.nodes){
      if(typeof node==='string')continue;
      for(const a of node.findAll('a')){
        if(a.context.isHidden)continue;
        const profile=authorAttr.test([a.attrs.class,a.attrs.rel,a.attrs.itemprop,a.attrs.href].join(' '))||/\/(?:user|people|member|profile|u)\//i.test(a.attrs.href||'');
        if(profile||mark||b.linkCount<=2&&t.length<120)add(a.spacedText(),profile?'profile':'anchor',i);
      }
    }
  }
  const texts=blocks.map(b=>b.isHidden?'':b.text.trim()),all=[...groups.values()];
  const strong=all.filter(a=>['meta','article','jsonld','direct','person','attribute'].some(f=>a.sources.has(f)));
  return all.map(({id,list,sources,indices})=>{
    const xs=[...indices].sort((a,b)=>near(a)-near(b));const i=xs[0]??-1,b=blocks[i],ctx=b?.context,t=texts[i]??'',v=list.join(' ');
    const dist=x=>i<0||x==null||x<0?999:Math.abs(i-x);
    const adj=[texts[i-1],texts[i+1]].filter(Boolean).join(' ');
    const hasName=text=>list.every(n=>text.includes(n));
    const stats=[...fields.map(k=>sources.has(k)),sources.size,indices.size,all.length,strong.length,
      list.length,v.length,/\p{Script=Han}/u.test(v),/^[一-龥]{2,4}$/.test(v),/\d/.test(v),/\s/.test(v),/^[A-Za-z]/.test(v),
      /来源|发布|时间|编辑|稿件|阅读|作者|登录|注册|评论|更新|链接|分享|首页|分类|点赞|返回|关注|更多|上一篇|下一篇|\d+月|\d+日/.test(v),
      /网站|日报|周刊|频道|中心|公司|学院|大学|编辑部|通讯社|出版社|新闻网|工作室|团队|报社|杂志|官方|本站|admin|anonymous/i.test(v),
      id===site,!!site&&site.includes(id),title.includes(id),id===base,!!base,base.split('|').length,!!base&&base.includes(id),
      hasName(meta.pageTitle??''),hasName(out.bodyText||''),strong.some(a=>a.id!==id&&a.id.includes(id)),
      !!b,dist(heading),dist(start),dist(last),i<start,i>last,i<heading,i<0?-1:i/blocks.length,
      t.length,date.test(t),date.test(adj),badRole.test(t),label.test(t),reporter.test(t),normalize(t)===id,
      /来源|來源/.test(t),/评论|回复|收藏|点赞|分享|登录/.test(t),/作者|撰文|署名|记者|記者/.test(adj),
      b?.linkCount??0,b?.tag==='a',b?.tag==='p',/^h\d$/.test(b?.tag??''),b?.tag==='li',
      kept.has(b?.blockId),pctx.blockInCard[i]??false,body.base[i]??0,ctx?.inHeader??false,ctx?.inArticle??false,
      ctx?.inFooter??false,ctx?.inAside??false,ctx?.chromeClassFlags.has('comment')??false,
      body.isArticleProb,out.authorPresence??0,out.authorConfidences[0]??0];
    return {id,list,indices:xs,features:stats.map(Number)};
  });
}

export function predict(model,rows,baseline){
  return baseline.length ? baseline : rankCredit(model,rows)?.list ?? baseline;
}

export function rankCredit(model,rows){
  if(!rows.length)return null;
  const matrix=Float32Array.from(rows.flatMap(r=>r.features));
  if(matrix.length!==rows.length*model.dim||!matrix.every(Number.isFinite))throw Error('Author feature mismatch');
  const scores=model.run(matrix,rows.length);
  const best=scores.reduce((best,x,i)=>x>scores[best]?i:best,0);
  return scores[best]>=model.cut ? {...rows[best],confidence:scores[best]} : null;
}
