import { anchors, resolve } from './references.js';
import { inspectBody, rescueFeatures } from './zh-rescue.js';
import { restoreCollections, restoreStructure } from './zh-structure.js';

const file = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|epub|zip|rar|7z|mp[34]|webm|m4a)(?:$|[?#])/i;
const attachment = /^(?:附件|附表|下载资料|下載資料)(?:列表|下载|下載|清单|清單)?\s*[:：]?$/u;
const media = /^(?:视频|音频|影片|原片|視頻|音訊)(?:链接|地址|連結|播放)\s*[:：]?$/u;
const end = /[。！？：:…][”」』）)]?$/u;
const section = /^(?:参考文献|参考资料|原文链接|脚注|相关阅读|推荐阅读|相关(?:文章|新闻|推荐)|热门文章|评论区|更多文章|延伸阅读)\s*[:：]?$/u;
const indexPath = /\/(?:archives?|tags?|category|categories|search|lists?|authors?)(?:\/|$)|\/page\/\d+(?:\/|$)/i;
const access = /^(?:您(?:暂时|当前)?(?:没有|无)(?:浏览|访问|阅读)权限|(?:请|需要)先?登录(?:后|才能|以)?(?:查看|阅读|下载)|仅限会员(?:阅读|查看)|此内容需要密码|您尚未登录)/u;
const stats = /^(?:当前位置\s*[:：]|[^。！？\n]{0,70}阅读\s*[(（][\d,]+[)）]\s*评论\s*[(（]\d+[)）])$/u;
const compact = s => (s||'').replace(/[\s\p{P}\p{S}]+/gu,'').toLowerCase();

const columns = /^(?:序号|编号|編號)\s*\|?\s*(?:标题|標題|文件名(?:称)?|附件名称)\s*\|?\s*(?:发布时间|日期|下载|下載)(?:\s|$)/u;
const download = /^(?:点击|点此|立即|點擊|點此)?(?:下载|下載)(?:附件|文件)?$/u;
const boundary = /^(?:往期(?:通知|文章|回顾)|历史公告|更多(?:公告|通知)|上一篇|下一篇|相关(?:下载|链接)|猜你喜欢|评论|留言|回复|版权声明|免责声明)\s*[:：]?$/u;

function resources(rows,heading,base,classified,weak){
  const files=new Set(),overrides=new Map(),seen=new Set();
  const self=resolve(base)?.split('#')[0];
  let box,linked,closed;
  for(const r of rows){
    if(r.hidden||r.excluded)continue;
    const {b,t,el,i}=r;
    if(attachment.test(t)&&!b.linkCount){box=el.parent;closed=null;r.control=r.fileControl=true;continue}
    if(box&&!el.ancestors().includes(box))box=null;
    if(box&&(section.test(t)||boundary.test(t)||/^h[1-6]$/.test(b.tag)&&!b.linkCount||b.tag==='p'&&!b.linkCount&&end.test(t))){
      closed=box;box=null;
    }
    const local=box&&heading>=0&&i>heading;
    const table=local&&b.tag==='table'&&columns.test(el.find('tr')?.spacedText()||t);
    if(!b.linkCount){
      if(table||local&&(columns.test(t)||file.test(t)||/^(?:暂无|没有|无|暫無|沒有|無)(?:可用)?附件[。！]?$/.test(t)))r.control=r.fileControl=true;
      continue;
    }
    if(closed&&el.ancestors().includes(closed)||!local&&!(r.container&&(heading>=0||classified)))continue;
    const labels=new Map(),nodes=[];
    const links=[...anchors(b)];
    const simple=r.linked||download.test(t)||links.length>0&&
      links.map(a=>a.spacedText()).join('').replace(/\s/g,'')===t.replace(/\s/g,'');
    if(local&&(table||simple||file.test(t))||simple&&file.test(t)&&!links.some(a=>resolve(a.attrs.href,base)))r.control=r.fileControl=true;
    if(media.test(t)&&!weak&&!r.kept){
      linked??=new Set(rows.filter(c=>c.kept&&c.b.linkCount).flatMap(c=>[...anchors(c.b)].map(a=>a.attrs.href)));
      if(links.every(a=>linked.has(a.attrs.href)))continue;
    }
    for(const a of links){
      if(a.context.inButton||a.context.inNav||a.context.isSrOnly||a.context.chromeClassFlags.has('related')||/\bsponsored\b/i.test(a.attrs.rel||''))continue;
      const url=resolve(a.attrs.href,base);
      if(!url||url.split('#')[0]===self||seen.has(url)||labels.has(url))continue;
      const text=a.spacedText().trim();
      if(!text||access.test(text)||/^(?:回复|上一篇|下一篇|登录|注册|返回首页|查看更多|更多)$|^(?:请先|請先)?(?:登录|登入|登錄|注册|註冊)(?:后|後|才|以|并)/.test(text))continue;
      const explicit=file.test(url)||'download' in a.attrs||media.test(t);
      if(!explicit&&!(local&&(table||simple||file.test(text))))continue;
      const name=download.test(text)&&a.attrs.download?.trim();
      labels.set(url,name||text);nodes.push(a);
    }
    if(!nodes.length)continue;
    files.add(i);
    if(table||simple&&local||simple&&download.test(t)){
      for(const url of labels.keys())seen.add(url);
      overrides.set(i,{...b,nodes,fileLabels:labels,text:[...labels.values()].join('\n')});
    }
  }
  return {files,overrides};
}

function roster(rows){
  const groups=new Map();
  for(const r of rows){
    if(r.excluded||!/^h[2-5]$/.test(r.b.tag)||r.b.linkCount||!/(?:院士|学者|學者|专家|專家|教授|研究员|研究員|委员|委員|成员|成員)$/.test(r.t))continue;
    const parent=r.el.parent,container=parent?.parent;
    if(!container)continue;
    const ids=[r.i];
    for(let j=r.i+1;j<rows.length;j++){
      const item=rows[j];
      if(item.hidden)continue;
      if(item.excluded||!item.el.ancestors().includes(parent)||!item.b.linkCount||!/^\p{Script=Han}{2,5}$/u.test(item.t))break;
      ids.push(j);
    }
    if(ids.length<4)continue;
    if(!groups.has(container))groups.set(container,[]);
    groups.get(container).push(ids);
  }
  for(const lists of groups.values())if(lists.length>=2)return lists.flat();
  return null;
}

function featureSeries(rows,meta){
  const intro=rows.find(r=>r.prose&&r.b.tag==='p'&&!r.b.linkCount&&r.t.includes('《'));
  const book=intro?.t.match(/《([^》]{4,})》/u)?.[1];
  if(!book||!meta.pageTitle?.includes(book))return null;
  const chapters=rows.filter(r=>!r.excluded&&r.b.linkCount&&/^h[2-5]$/.test(r.b.tag)&&r.t.includes(book));
  if(chapters.length<3)return null;
  return [intro.i,...chapters.map(r=>r.i)];
}

function forumMessages(rows,current){
  const messages=new Map();
  for(const {b,i,el,hidden} of rows){
    if(hidden||b.tag!=='table'||!/^pid\d+$/.test(el.attrs.id||'')||!el.ancestors().some(a=>a.attrs.id==='postlist'))continue;
    const message=el.findAll('td').find(a=>a.attrs.id==='postmessage_'+el.attrs.id.slice(3)&&!a.context.isHidden);
    const author=el.findAll('div').find(a=>!a.context.isHidden&&a.classes().includes('authi')&&/发表[于於]|發表[於于]/.test(a.spacedText()));
    if(message&&author&&message.readableText().trim())messages.set(i,{...b,nodes:[message],text:author.spacedText()+'\n'+message.readableText()});
  }
  if(!messages.size)return null;
  const ids=new Set(current.filter(r=>!r.hidden&&!r.title&&!r.control&&
    !(/^免责声明[:：]/.test(r.t)&&r.el.ancestors().some(n=>/footer/i.test(n.attrs.class||'')))).map(r=>r.i));
  for(const i of messages.keys())ids.add(i);
  return {ids:[...ids].sort((a,b)=>a-b),confirmed:true,overrides:messages};
}

function authoredList(rows,heading,meta){
  const lead=rows[heading+1];
  if(heading<0||meta.ogType!=='article'||!lead?.description||lead.hidden||lead.card||lead.control||lead.t.length<15||lead.linked||
      !/^(?:p|div|#inline)$/.test(lead.b.tag)||lead.b.context.inAside||lead.b.context.inForm)return null;
  const ids=[lead.i];
  for(let i=lead.i+1;i<rows.length;i++){
    const r=rows[i];
    if(r.hidden)continue;
    if(r.b.tag!=='li'||!r.description||r.linked||r.b.context.inAside||r.b.context.inForm||r.control)break;
    if(!r.el.ancestors().includes(lead.el.parent))break;
    ids.push(i);
  }
  return ids.length>=3?ids:null;
}

function bookOutline(rows){
  const first=rows.find(r=>!r.excluded&&/^第一章[.、：\s]/u.test(r.t));
  if(!first)return null;
  const list=[first.el,...first.el.ancestors()].find(a=>a.tag==='ol');
  if(!list)return null;
  const ids=[];let chapters=0,entries=0;
  for(let i=first.i;i<rows.length;i++){
    const r=rows[i];
    if(r.hidden)continue;
    if(r.excluded||!r.el.ancestors().includes(list))break;
    if(/^第[一二三四五六七八九十百]+章[.、：\s]/u.test(r.t))chapters++;
    else if(/^\d+\.\d+[.、：\s]/.test(r.t)&&r.b.linkCount)entries++;
    else break;
    ids.push(i);
  }
  return chapters>=3&&entries>=3?ids:null;
}

function projectDetails(rows,heading,current){
  if(heading<0)return null;
  const details=rows.filter(r=>r.i>heading&&r.prose&&r.container&&r.b.tag==='p'&&/^[\p{Script=Han}]{2,7}[:：]\s*\S/u.test(r.t));
  if(details.length<2||!details.some(r=>/^(?:相机|相機|镜头|鏡頭|焦距|胶卷|膠卷|光圈|曝光|拍摄时间)[:：]/.test(r.t)))return null;
  const group=details.filter(r=>r.container===details[0].container);
  if(group.length<2||!current.every(r=>group.includes(r)||r.title||r.control||r.el.ancestors().some(n=>/author[-_]card/i.test(n.attrs.class||''))))return null;
  return group.map(r=>r.i);
}

function modelAdditions(info,base,scores,model,keep){
  if(!model)return;
  const candidates=rescueFeatures(info,base,scores);
  if(!candidates.length)return;
  const matrix=Float32Array.from(candidates.flatMap(r=>r.x));
  if(matrix.length!==candidates.length*model.dim||!matrix.every(Number.isFinite))return;
  const probs=model.run(matrix,candidates.length);
  const seen=new Set([...keep].map(i=>info.rows[i].t));
  for(const [j,{i}] of candidates.entries()){
    const r=info.rows[i];
    if(!(probs[j]>=model.cut)||r.control||!r.scope||seen.has(r.t)||section.test(r.t))continue;
    const adjacent=[info.rows[i-1],info.rows[i+1]].some(a=>a?.kept&&a.scope===r.scope&&a.prose);
    if(!adjacent&&!r.description)continue;
    keep.add(i);seen.add(r.t);
  }
}

export function recoverBody({root,blocks,meta,pctx,body},selected,scores,model,classified,discussion=false){
  const info=inspectBody(root,blocks,meta,pctx,selected);
  const {rows,groups}=info;
  const page=compact(meta.pageTitle);
  const heading=rows.find(r=>{
    if(r.hidden)return false;
    if(r.b.tag==='div'&&!r.b.linkCount&&!r.card&&/tit(?:le)?s?\b/i.test(r.el.attrs.class||'')){
      const key=compact(r.t);
      return key.length>=2&&page.startsWith(key);
    }
    if(!/^h[1-3]$/.test(r.b.tag))return false;
    if(r.title)return true;
    const key=compact(r.t);
    return r.b.tag==='h1'&&key.length>=2&&page.startsWith(key)&&
      (!r.b.linkCount||[...anchors(r.b)].every(a=>a.attrs.href?.startsWith('#')));
  })?.i??info.heading;
  if(heading>=0)rows[heading].title=true;
  const current=selected.map(i=>rows[i]);
  if(heading>=0&&(discussion||rows.some(r=>!r.hidden&&/^(?:讨论数量|討論數量|最佳答案|全部回答)\s*[:：]?\s*\d*$/.test(r.t)))){
    const messages=[],posts=[];
    for(const r of rows){
      if(r.hidden||r.i<=heading||r.control||/^(?:举报|回复|评论|点赞|展开|本作品采用《CC)/.test(r.t))continue;
      const path=[r.el,...r.el.ancestors()];
      if(path.some(a=>a.classes().includes('markdown-body'))&&path.some(a=>a.classes().includes('article-content')))posts.push(r.i);
      if(path.some(a=>a.classes().includes('comments-feed'))&&path.some(a=>a.classes().some(c=>c==='markdown-reply'||c==='reply-comments-content')))messages.push(r.i);
    }
    if(messages.length&&posts.length){
      const prior=current.filter(r=>!r.hidden&&!r.title&&!r.control&&!r.excluded).map(r=>r.i);
      return {ids:[...new Set([...prior,...posts,...messages])].sort((a,b)=>a-b),confirmed:true};
    }
  }
  if(discussion){
    const messages=forumMessages(rows,current);
    if(messages)return messages;
    const post=current.some(r=>r.prose&&r.el.ancestors().some(a=>/(?:^|\s)(?:discuss-post|topic-body|thread-post|post-content)(?:\s|$)/i.test(`${a.attrs.class||''} ${a.attrs.id||''}`)));
    if(!post&&!classified&&/^專題|^专题/u.test(meta.pageTitle||'')){
      const keep=new Set(selected);
      if(restoreCollections(rows,meta,heading,keep,pctx.url,classified))return {ids:[...keep].sort((a,b)=>a-b),confirmed:true};
    }
    return {ids:selected,confirmed:post&&heading>=0};
  }
  const hiddenResult=r=>/^h[1-6]$/.test(r.b.tag)&&/(?:测验|测试|答题|測驗|測試).{0,6}(?:完成|结束|結果|结果)/.test(r.t)&&
    r.el.ancestors().some(a=>/(?:^|[\s_-])hidden(?:$|[\s_-])/i.test(a.attrs.class||''));
  if(heading>=0&&current.some(hiddenResult)){
    const intro=rows.find(r=>!r.hidden&&r.i>heading&&r.b.tag==='p'&&!r.b.linkCount&&r.container&&
      r.el.ancestors().some(a=>/(?:quiz|test)[-_]header/i.test(a.attrs.class||'')));
    if(intro){
      const safe=current.filter(r=>!r.title&&!hiddenResult(r)).map(r=>r.i);
      return {ids:[...new Set([...safe,intro.i])].sort((a,b)=>a-b),confirmed:true};
    }
  }
  const restricted=rows.some(r=>!r.hidden&&access.test(r.t));
  if(restricted&&current.every(r=>r.title||r.hidden||r.control||access.test(r.t)||stats.test(r.t)))return {ids:[],confirmed:false,final:true};
  for(const r of rows){
    if(r.b.context.inCode||r.b.tag==='pre'){r.control=false;continue}
    if(stats.test(r.t)||access.test(r.t)||/^[（(]?(?:摄像|摄影|攝影|剪辑|剪輯|图文)\s*[:：][^。！？\n]{1,50}$/u.test(r.t)||
        /^作者[:：][\s\S]*(?:许可[:：]|著作权归|版权归|未经授权)/u.test(r.t))r.control=true;
  }
  const pointer=r=>media.test(r.t)||/^(?:PPT|PDF|视频分享|课件|附件)\s*[:：]$/i.test(r.t);
  const related=rows.find(r=>!r.hidden&&/^(?:为你推荐|為你推薦|推荐阅读|相关推荐|相关文章|猜你喜欢)$/.test(r.t));
  const isSuggestion=r=>r.card&&related&&r.i>related.i&&r.b.linkCount&&pctx.blockInCard[r.i];
  const empty=current.every(r=>r.control||r.hidden||r.title||isSuggestion(r)||pointer(r));
  const weak=empty||current.every(r=>r.control||r.hidden||r.title||isSuggestion(r)||r.excluded&&!r.b.context.inCode||pointer(r));
  const keep=new Set(selected);
  const pageURL=pctx.url||meta.canonicalUrl;
  const pathname=(pageURL||'').replace(/^https?:\/\/[^/]+/i,'').split(/[?#]/)[0];
  const index=indexPath.test(pathname)||pathname==='/'&&pctx.repeatedCardCount>=3;
  const multiple=pctx.articleTagCount>1||index;
  let confirmed=false;
  const details=projectDetails(rows,heading,current);
  if(details)return {ids:details,confirmed:true};
  if(!index&&heading>=0&&pctx.articleTagCount>=3&&current.filter(r=>r.article&&r.b.tag==='p').length>=2){
    const lead=rows[heading+1];
    if(lead?.prose&&!lead.article&&/(?:列出|汇总|彙整|整理|清单|清單|一览|一覽)/.test(lead.t)){
      keep.add(lead.i);
      for(const r of rows)if(r.article&&!r.excluded&&r.b.tag==='p'&&!r.control&&!r.b.linkCount&&end.test(r.t))keep.add(r.i);
      confirmed=true;
    }
  }
  if(!classified||weak){
    const banner=current.every(r=>r.excluded||r.el.ancestors().some(a=>/banner/i.test(a.attrs.class||'')));
    const list=(weak||banner)&&roster(rows)||weak&&featureSeries(rows,meta);
    if(list)return {ids:list,confirmed:true};
  }
  const directory=current.length>=3&&current.filter(r=>/https?:\/\//i.test(r.t)).length>=current.length*.75;
  if(!index&&!restricted){
    if(!multiple)restoreStructure(rows,keep,pageURL);
    if(!directory&&restoreCollections(rows,meta,heading,keep,pageURL,classified))confirmed=true;
  }
  const archivePost=/\/archives?\/[^/]+\/?$/i.test(pathname)&&heading>=0;
  if(!classified&&(!index||archivePost)&&!directory&&!restricted){
    const list=authoredList(rows,heading,meta)||bookOutline(rows);
    if(list){
      for(const i of list)keep.add(i);
      confirmed=true;
    }
    if(heading>=0&&pctx.repeatedCardCount===0){
      const lead=rows[heading+1];
      const parent=rows[heading].el.parent;
      if(lead?.prose&&lead.b.tag==='p'&&lead.t.length>=25&&end.test(lead.t)&&!lead.b.linkCount&&
        (lead.el.parent===parent||lead.el.parent?.parent===parent)){
        if(rows[heading].b.tag==='div'&&/tit/i.test(rows[heading].el.attrs.class||''))keep.delete(heading);
        keep.add(lead.i);confirmed=true;
      }
    }
  }
  if(!classified&&!directory&&!restricted){
    const og=compact(meta.ogTitle);
    const article=current.some(r=>!r.hidden&&!r.excluded&&!r.control&&!r.linked&&!r.card&&
      (r.description&&r.prose&&r.t.length>=10&&(heading>=0||r.b.context.inMain)||
       r.t.length>=20&&page&&page===og&&page.startsWith(compact(r.t).slice(0,18))&&/[。！？：，、]/.test(r.t)));
    const lines=current.filter(r=>r.prose&&r.description&&r.b.tag==='p'&&!r.b.linkCount&&end.test(r.t));
    const passage=lines.length>=3&&lines.some((r,j)=>j>=2&&lines[j-2].i===r.i-2&&lines[j-2].el.parent===r.el.parent);
    const table=heading>=0&&current.some(r=>r.i===heading+1&&r.b.tag==='table'&&!r.excluded&&r.t.includes('\n')&&r.b.wordCount>=15&&!r.linked);
    const doc=heading>=0&&(current.some(r=>r.prose&&r.i>heading&&r.el.ancestors().some(a=>
      /(?:^|[\s_-])(?:doc[-_]markdown|markdown[-_]body|chapter|manual)(?:$|[\s_-])/i.test(a.attrs.class||'')))||
      /^目[录錄]$/.test(rows[heading+1]?.t||'')&&current.filter(r=>r.b.tag==='li'&&r.b.linkCount&&
        r.el.ancestors().some(a=>a.classes().some(c=>/^(?:chunklist|toctree|chapter-list)$/.test(c)))).length>=3);
    const permalink=archivePost&&current.some(r=>r.prose&&r.description&&r.b.context.inMain);
    confirmed=confirmed||permalink||!index&&(article||table||doc||passage);
  }
  const {files,overrides}=multiple?{files:new Set()}:resources(rows,heading,pageURL,classified,weak);
  for(const i of files)keep.add(i);
  if(files.size&&heading>=0)confirmed=true;
  if(!multiple&&groups.size&&!restricted&&!directory){
    const byline=rows.find(r=>r.i>heading&&/(?:发[布表]时间|发布日期|时间|来源)\s*[:：]/.test(r.t));
    for(const group of groups.values()){
      const first=group[0];
      const scoped=!!first.container||!!first.article;
      const titled=heading>=0&&heading<first.i;
      const matches=group.some(r=>r.description&&r.t.length>=10);
      const prose=group.some(r=>r.t.length>=20&&/[。！？]/.test(r.t));
      const anchors=group.filter(r=>r.kept);
      const afterTitle=titled&&byline&&byline.i<first.i;
      const clear=prose&&(scoped&&(titled||matches||group.length>=2)||titled&&(afterTitle||first.b.context.inMain))||
        scoped&&titled&&files.size&&group.some(r=>r.t.length>=10);
      const short=scoped&&titled&&group.length<=6&&group.some(r=>r.t.length>=5&&end.test(r.t));
      if(clear||short||titled&&matches&&first.b.context.inMain) {
        if(weak&&(!anchors.length||empty)){
          for(const r of group)if(!r.control&&(r.description||r.b.tag==='p'&&(end.test(r.t)||r.t.length>=12)))keep.add(r.i);
        }
        if(group.some(r=>keep.has(r.i)))confirmed=true;
      }
      if(!scoped||!anchors.length||!titled||group.length>6||group.some(r=>section.test(r.t)))continue;
      for(const r of group){
        if(r.kept||r.control||r.b.tag!=='p'||r.b.linkCount||!end.test(r.t))continue;
        const neighbor=anchors.some(a=>a.el.parent===r.el.parent&&Math.abs(a.i-r.i)===1);
        if(neighbor&&(r.description||/[：:]$/.test(r.t)||r.t.length>=8&&group.length<=3))keep.add(r.i);
      }
    }
    if(classified||confirmed)modelAdditions(info,body.base,scores,model,keep);
  }
  const fileOnly=rows.some(r=>r.fileControl)&&[...keep].every(i=>files.has(i)||rows[i].control||rows[i].hidden||rows[i].title||isSuggestion(rows[i]));
  if(fileOnly)return {ids:[...files],confirmed:files.size>0&&heading>=0,overrides,final:true};
  for(const i of keep)if(rows[i].fileControl&&!files.has(i)&&!attachment.test(rows[i].t))keep.delete(i);
  const hasBody=files.size>0||[...keep].some(i=>!rows[i].control&&!rows[i].hidden&&!rows[i].title&&!isSuggestion(rows[i]));
  if(weak&&hasBody){
    for(const r of current)if(!files.has(r.i)&&(r.control||r.hidden||r.title||isSuggestion(r)))keep.delete(r.i);
  }else if(!hasBody&&current.every(r=>r.control||r.hidden||r.title)){
    const onlyJunk=current.some(r=>r.control||r.hidden)||current.every(r=>/^h[1-3]$/.test(r.b.tag));
    if(onlyJunk&&keep.size===selected.length)keep.clear();
  }
  return {ids:[...keep].sort((a,b)=>a-b),confirmed:confirmed&&keep.size>0,overrides};
}
