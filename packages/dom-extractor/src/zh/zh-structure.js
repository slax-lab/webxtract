import { anchors, resolve } from './references.js';

const group = (map,key,value) => {
  if (!map.has(key)) map.set(key,[]);
  map.get(key).push(value);
};
const path = r => [r.el,...r.el.ancestors()];
const inside = (r,node) => r.el===node || r.el.ancestors().includes(node);
const key = text => (text||'').replace(/[\s\p{P}\p{S}]+/gu,'').toLowerCase();
const stop = /^(?:往期回顾|近期文章|相关阅读|相关文章|相关推荐|更多文章|热门文章|推荐阅读|猜你喜欢|关注我们|联系我们|扫码|广告|版权声明|related posts|see also)\s*[:：]?$/iu;
const usable = r => r && !r.excluded && !r.control && !stop.test(r.t) &&
  !r.b.context.chromeClassFlags.has('related') && !r.b.context.chromeClassFlags.has('comment');
const linkedHeading = r => usable(r) && /^h[2-6]$/.test(r.b.tag) && r.b.linkCount===1;
const anchor = r => [...anchors(r.b)].find(a=>a.attrs.href && !/\bsponsored\b/i.test(a.attrs.rel||''));
const sameParent = (r,s) => r.el.parent===s.el.parent;

function exhibits(rows,keep){
  const tables=new Map();
  for(const r of rows){
    if(r.b.tag!=='table'||!usable(r))continue;
    const tr=r.el.findAll('tr');
    if(tr.length<2||r.b.linkCount>tr.length||r.el.findAll('table').length!==1)continue;
    const cells=n=>n.children.filter(c=>c.tag==='th'||c.tag==='td');
    const header=cells(tr[0]);
    if(header.length<3||header.some(c=>!c.spacedText()||c.find('a'))||tr.some(n=>cells(n).length!==header.length))continue;
    group(tables,JSON.stringify(header.map(c=>c.spacedText())),r);
  }
  for(const items of tables.values()){
    if(items.length<2||rows.slice(items[0].i,items.at(-1).i).some(r=>!r.hidden&&r.b.tag!=='table'))continue;
    const intro=[];
    for(let i=items[0].i-1;i>=0;i--){
      const r=rows[i];
      if(!usable(r)||r.b.tag!=='p'||r.b.linkCount||!/[。:：]$/.test(r.t))break;
      intro.push(r);
      if(/[:：]$/.test(r.t))break;
    }
    if(!intro.some(r=>r.kept)||!/[：:]$/.test(intro.at(-1).t))continue;
    const root=intro[0].el.ancestors().find(n=>inside(items[0],n));
    if(!root||/^(?:#document|html|body)$/.test(root.tag)||!items.every(r=>inside(r,root)))continue;
    for(const r of [...intro,...items])keep.add(r.i);
  }
}

function manual(rows,keep,base){
  const trees=new Map(),definitions=new Map(),targets=new Set();
  for(const r of rows){
    if(!usable(r))continue;
    if(r.kept&&/^h[1-6]$/.test(r.b.tag))for(const n of r.el.iterElements())if(n.attrs.id)targets.add(n.attrs.id);
    if(r.b.tag==='dt'||r.b.tag==='dd'||r.b.tag==='p'&&r.el.parent?.tag==='dd'){
      const dl=r.el.ancestors().find(n=>n.tag==='dl');
      if(dl&&r.scope)group(definitions,dl,r);
    }
    if(!r.b.linkCount)continue;
    const tree=path(r).find(n=>n.classes().some(c=>/^(?:toctree-wrapper|chunklist|chapter-list|toc|article-outline|table-of-contents)$/i.test(c)));
    if(tree)group(trees,tree,r);
  }
  const linked=new Map();
  for(const r of rows){
    if(!r.scope||!linkedHeading(r))continue;
    const list=path(r).find(n=>n.tag==='ul'||n.tag==='ol');
    if(list&&r.t.length<=60&&anchor(r))group(linked,list,r);
  }
  for(const items of linked.values()){
    if(items.length<4||!items.every(r=>r.b.tag===items[0].b.tag&&r.el.parent?.tag===items[0].el.parent?.tag&&r.el.parent?.parent?.tag===items[0].el.parent?.parent?.tag))continue;
    if(!items.every(r=>resolve(anchor(r).attrs.href,base)))continue;
    for(const r of items){
      if(r.kept)continue;
      const near=items.filter(s=>s.kept&&Math.abs(s.i-r.i)<=8);
      if(near.length>=3&&near.some(s=>s.i<r.i)&&near.some(s=>s.i>r.i))keep.add(r.i);
    }
  }
  for(const [tree,items] of trees){
    const before=rows[items[0].i-1],links=items.flatMap(r=>[...anchors(r.b)]);
    if(!links.length||links.some(a=>!a.attrs.href))continue;
    const inline=tree.context.inArticle&&items.length>=2&&links.every(a=>{
      try{return a.attrs.href.startsWith('#')&&targets.has(decodeURIComponent(a.attrs.href.slice(1)))}catch{return false}
    });
    if(!inline){
      const section=tree.ancestors().find(n=>/^(?:section|article|main)$/.test(n.tag));
      if(!section||items.length<3||!tree.classes().some(c=>/^(?:toctree-wrapper|chunklist|chapter-list)$/.test(c)))continue;
      if(!rows.some(r=>r.i<items[0].i&&r.kept&&r.b.tag==='p'&&usable(r)&&inside(r,section)))continue;
      if(!links.every(a=>{
        const href=a.attrs.href;
        if(href.startsWith('#'))return true;
        const url=resolve(href,base);
        return url&&resolve(base)?new URL(url).origin===new URL(base).origin:!/^\w+:|^\/\//.test(href);
      }))continue;
    }
    if(usable(before)&&/^(?:本文|文章)?目[录錄]$/.test(before.t))keep.add(before.i);
    for(const r of items)keep.add(r.i);
  }
  for(const [dl,items] of definitions){
    const terms=items.filter(r=>r.b.tag==='dt');
    if(terms.length<2||!items.some(r=>r.kept&&r.b.tag!=='dt')||!terms.every(r=>{
      const s=rows[r.i+1];return usable(s)&&s.t.length>=15&&inside(s,dl)&&path(s).some(n=>n.tag==='dd');
    }))continue;
    const lead=rows[terms[0].i-1];
    if(!usable(lead)||lead.b.tag!=='p'||lead.el.parent!==dl.parent||!/[。！？：]$/.test(lead.t))continue;
    for(const r of [lead,...items])keep.add(r.i);
  }
}

function editorialLists(rows,keep){
  const described=new Map(),quotes=new Map(),facts=new Map();
  const galleries=new Set(rows.filter(r=>r.kept&&r.article&&r.b.tag==='figcaption').map(r=>r.article));
  for(const r of rows){
    if(!usable(r))continue;
    const {i,el,t,b}=r,next=rows[i+1];
    if(b.tag==='p'&&b.linkCount===1&&el.parent?.tag==='li'&&usable(next)&&sameParent(r,next)&&next.b.tag==='p'&&!next.b.linkCount){
      const list=el.parent.parent;
      if(list?.tag==='ul'||list?.tag==='ol')group(described,list,[r,next]);
    }
    if(/^h[2-5]$/.test(b.tag)&&/^\d+[.、]?$/.test(t)&&r.article&&usable(next)&&next.el.parent?.tag==='blockquote'&&next.el.parent.parent===el.parent){
      group(quotes,el.parent,[r,next]);
    }
    if(galleries.has(r.article)&&/^[^:：\n]{1,16}[:：]\s*\S/.test(t)&&path(r).some(n=>n.classes().some(c=>/(?:^|[-_])(?:specs|specifications|facts)(?:[-_]|$)/i.test(c))))group(facts,r.article,r);
    if(/^摘自《[^》]+》$|^[选選]自《[^》]+》$/.test(t)&&next?.kept&&/^(?:译文|譯文|注释|註釋)/.test(next.t))keep.add(i);
    if(!rows[i-1]?.kept||!/^[(（]?注[:：].{0,48}(?:排序|排列|排名|不分先后)/u.test(t)||!usable(next))continue;
    const list=path(next).find(n=>n.tag==='ul'||n.tag==='ol');
    if(!list)continue;
    const entries=new Map();
    for(let j=i+1;j<rows.length;j++){
      const item=rows[j],li=path(item).find(n=>n.tag==='li'&&n.parent===list);
      if(!li||!usable(item)||!/^(?:h[2-6]|p|div|#inline)$/.test(item.b.tag))break;
      group(entries,li,item);
    }
    if(entries.size<3||![...entries.values()].every(rs=>rs.length>=2&&/^h[2-6]$/.test(rs[0].b.tag)))continue;
    keep.add(i);
    for(const group of entries.values())for(const s of group)keep.add(s.i);
  }
  for(const items of facts.values())if(items.length>=3)for(const r of items)keep.add(r.i);
  for(const pairs of quotes.values())if(pairs.length>=3&&pairs.some(([,s])=>s.kept))for(const r of pairs.flat())keep.add(r.i);
  const groups=new Map();
  for(const [list,pairs] of described){
    const h=rows[pairs[0][0].i-1];
    if(pairs.length>=2&&usable(h)&&/^h[2-5]$/.test(h.b.tag)&&!h.b.linkCount&&h.el.parent===list.parent)group(groups,list.parent,[h,...pairs.flat()]);
  }
  for(const lists of groups.values()){
    if(lists.length<2||!lists.some(rs=>rs.some(r=>r.kept&&r.b.tag==='p'&&!r.b.linkCount)))continue;
    for(const r of lists.flat())keep.add(r.i);
  }
}

export function restoreStructure(rows,keep,base){
  if(!keep.size)return;
  if(rows.some(r=>r.b.tag==='table'))exhibits(rows,keep);
  manual(rows,keep,base);
  editorialLists(rows,keep);
}

function chapterCards(rows,lead,keep){
  let section;
  const groups=new Map();
  for(let j=lead.i+1;j<rows.length;j++){
    const r=rows[j],s=rows[j+1];
    if(r.scope!==lead.scope||stop.test(r.t))break;
    if(!usable(r))continue;
    if(r.b.tag==='h2'&&!r.b.linkCount)section=r;
    if(section&&linkedHeading(r)&&r.b.tag==='h3'&&usable(s)&&s.b.tag==='p'&&s.t.length>=10&&sameParent(r,s)&&!s.b.linkCount)group(groups,section,[r,s]);
  }
  if(groups.size<2||![...groups.values()].every(pairs=>pairs.length>=2&&pairs.some(([,s])=>s.kept)))return false;
  keep.add(lead.i);
  for(const [h,pairs] of groups){keep.add(h.i);for(const r of pairs.flat())keep.add(r.i)}
  return true;
}

function reportChapters(rows,keep){
  const lead=rows.find(r=>!r.hidden);
  if(!lead||lead.b.tag!=='p'||!/(?:白皮书|白皮書|研究报告|研究報告)/u.test(lead.t))return false;
  const titles=[];let i=lead.i+1;
  while(rows[i]?.b.tag==='li'&&anchor(rows[i])?.attrs.href.startsWith('#'))titles.push(key(rows[i++].t));
  if(titles.length<3||new Set(titles).size!==titles.length)return false;
  const start=i;
  for(const title of titles){
    const h=rows[i++];
    if(!usable(h)||h.b.tag!=='h1'||key(h.t)!==title)return false;
    const begin=i;
    while(linkedHeading(rows[i])&&usable(rows[i+1])&&rows[i+1].b.tag==='p'&&sameParent(rows[i],rows[i+1]))i+=2;
    if(i===begin)return false;
  }
  if(rows.slice(start,i).filter(r=>r.kept).length<2)return false;
  keep.add(lead.i);
  for(let j=start;j<i;j++)keep.add(j);
  return true;
}

function calloutGroups(rows,keep){
  const groups=new Map();
  for(const r of rows){
    if(!r.b.context.inMain||!usable(r)||r.b.tag!=='p')continue;
    const box=r.el.ancestors().find(n=>n.classes().includes('callout'));
    const next=rows[r.i+1];
    if(!box||!usable(next)||!inside(next,box)||!box.parent?.classes().includes('callouts'))continue;
    if(r.b.linkCount===1&&next.b.tag==='#inline'&&next.t.length>=10||!r.b.linkCount&&next.b.tag==='div'&&next.b.linkCount)group(groups,box.parent,[r,next]);
  }
  const sets=[...groups.values()].filter(pairs=>pairs.length>=3);
  if(sets.length<2||!sets.some(ps=>ps.filter(([,s])=>s.kept&&s.b.tag==='#inline').length>=2)||
    !sets.some(ps=>ps.every(([r,s])=>!r.b.linkCount&&s.b.linkCount)))return false;
  for(const pairs of sets){
    const prior=rows[pairs[0][0].i-1];
    if(usable(prior)&&/^h[23]$/.test(prior.b.tag))keep.add(prior.i);
    for(const r of pairs.flat())keep.add(r.i);
  }
  return true;
}

function serialColumns(rows,keep){
  const series=new Map();
  for(const r of rows){
    if(!usable(r)||!r.b.linkCount||!r.card)continue;
    const part=r.t.match(/[—\s]([一二三四五六七八九十])论([^。！？\s]{6,})/u),s=rows[r.i+1];
    if(!part||!usable(s)||!sameParent(r,s)||s.t.length<20||!anchor(r)||anchor(r).attrs.href!==anchor(s)?.attrs.href)continue;
    group(series,r.el.parent.parent,{r,s,topic:part[2],part:'一二三四五六七八九十'.indexOf(part[1])});
  }
  for(const items of series.values()){
    if(items.length<3||!items.some(a=>a.r.kept||a.s.kept)||!items.every((a,j)=>a.part===items[0].part+j&&a.topic.startsWith(items[0].topic.slice(0,6))))continue;
    for(const {r,s} of items){keep.add(r.i);keep.add(s.i)}
    return true;
  }
  return false;
}

export function restoreCollections(rows,meta,heading,keep,base,classified){
  const title=meta.pageTitle||'';
  if(!title||/^(?:分类|标签|归档|搜索结果|首页|最新文章|全部文章)(?:[\s:：|｜-]|$)/.test(title))return false;
  const lead=rows[heading+1];
  if(heading>=0&&meta.ogType==='article'&&/(?:文档|文件|手册|手冊|指南|教程)/.test(title)&&
      usable(lead)&&lead.b.tag==='p'&&lead.description&&lead.scope&&lead.t.length>=15&&chapterCards(rows,lead,keep))return true;
  if(reportChapters(rows,keep))return true;
  if(!classified&&calloutGroups(rows,keep))return true;
  if(!classified&&serialColumns(rows,keep))return true;
  const name=key(title.split(/[|｜_]|\s[-–—]\s/)[0]);
  const special=/^(?:专题|专栏|專題|專欄)\s*[|｜:：]/u.test(title);
  if(!special&&name.length<5)return false;
  const cards=new Map();
  for(const r of rows){
    if(!linkedHeading(r))continue;
    const chain=r.el.ancestors(),list=chain.find(n=>n.tag==='ul'||n.tag==='ol');
    const wrapper=chain.find(n=>n.tag==='a');
    const parent=list||wrapper?.parent?.parent;
    if(!parent||/^(?:body|html|#document)$/.test(parent.tag))continue;
    const url=resolve(anchor(r)?.attrs.href,base);
    if(url)group(cards,parent,{r,url});
  }
  for(const [parent,items] of cards){
    if(items.length<3||new Set(items.map(x=>x.url)).size<3)continue;
    const first=items[0].r.i;
    const intro=rows.slice(Math.max(0,first-3),first).find(r=>usable(r)&&!r.b.linkCount&&r.t.length>=25&&/[。！？]$/.test(r.t)&&
      (r.description||special&&r.kept&&r.b.context.inMain&&key(title).startsWith(key(rows[r.i-1]?.t))&&rows[r.i-1]?.t.length>=6));
    const matches=items.filter(({r})=>key(r.t).includes(name));
    if(!intro){
      if(classified||name.length<10||parent.tag!=='ul'||matches.length<6||matches.length*3<items.length||matches.filter(({r})=>r.kept).length<2)continue;
      for(const {r} of matches)keep.add(r.i);
      return true;
    }
    if(!special&&matches.length*2<items.length)continue;
    if(special&&!inside(items[0].r,intro.scope))continue;
    if(special&&!classified)for(const i of keep)if(i<intro.i&&!rows[i].prose)keep.delete(i);
    keep.add(intro.i);
    for(const {r} of items){
      keep.add(r.i);
      const s=rows[r.i+1];
      if(usable(s)&&s.b.tag==='p'&&sameParent(r,s)&&s.t.length>=10)keep.add(s.i);
    }
    return true;
  }
  return false;
}
