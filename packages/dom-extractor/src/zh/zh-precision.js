import { inspectBody } from './zh-rescue.js';

const directory = /\/(?:categories|category|tags?|archives?|authors?|page|index|search|lists?|topics|columns?)(?:\/|$)/i;
const indexTitle = /^(?:分类|分類|标签|標籤|目录|归档|歸檔|首页|首頁|搜索结果|全部文章|文章列表|所有文章|最新文章)|(?:分类归档|文章归档|第\s*\d+\s*页|文章列表|archives?\b)/iu;
const noise = /^(?:上一[篇页]|下一[篇页]|更多(?:文章|新闻)|相关(?:文章|阅读|推荐|新闻)|近期文章|推荐阅读|版权|免责声明|凡本报注明|订阅|注册|登录|微信登录|分享|扫码|打赏|点击关注|关注我们|长按|全站搜[索尋]|评论(?:区)?$|返回首页|广告|本文转载|阅读原文|edit this page|previous |next )/iu;
const source = /^(?:论文(?:原文|全文)?(?:链接|地址|网址)?|原[文始](?:链接|地址|资料|论文)|项目(?:主页)?链接|文献链接|相关论文信息|参考(?:链接|文献|资料)|論文連結|原文連結|DOI)\s*[:：]/iu;
const heading = /^h[1-6]$/;
const log = n=>Math.log1p(Math.max(0,n));
const bool = x=>Number(!!x);
const sentence = t=>/[。！？…][”’」』）)]?(?:\s*[（(][^()（）]{1,15}[)）])?$/u.test(t);
const tags=['p','div','#inline','li','h1','h2','h3','blockquote','figcaption','table','pre','dt','dd'];

export function precisionInputs(prep,selected,scores,withBlocks=true){
  const {root,blocks,meta,pctx,body}=prep;
  const {rows,heading:head}=inspectBody(root,blocks,meta,pctx,selected);
  const visible=rows.filter(r=>!r.hidden),current=visible.filter(r=>r.kept);
  const n=visible.length||1,ns=current.length||1;
  const count=(list,fn)=>list.reduce((total,r)=>total+bool(fn(r)),0);
  const sum=(list,fn)=>list.reduce((total,r)=>total+fn(r),0);
  const pathname=(pctx.url||meta.canonicalUrl||'').replace(/^https?:\/\/[^/]+/i,'').split(/[?#]/)[0];
  const lead=r=>r.prose&&r.t.length>=16&&sentence(r.t);
  const line=r=>r.b.tag==='p'&&!r.linked&&r.t.length>=18;
  const linked=r=>r.b.linkCount&&heading.test(r.b.tag);
  const title=visible.some(r=>r.title&&heading.test(r.b.tag));
  const structured=meta.jsonldArticles.some(a=>a.isArticleType&&a.headline);
  const listing=directory.test(pathname)||indexTitle.test(meta.pageTitle||'')||pathname==='/'||/\/page\/\d+/i.test(pathname);
  const linkedHeads=count(visible,linked),cards=count(current,r=>r.card),article=count(current,r=>r.article),prose=count(current,lead);
  const dates=count(visible,r=>/\d{4}[-年./]\d{1,2}[-月./]\d{1,2}/.test(r.t));
  const length=sum(current,r=>r.t.length),total=sum(visible,r=>r.t.length);
  const x=[body.isArticleProb,meta.ogType==='article',structured,title,head>=0,meta.metaAuthors.length>0,meta.metaDates.length>0,
    pathname==='/',directory.test(pathname),indexTitle.test(meta.pageTitle||''),log(pathname.split('/').filter(Boolean).length),
    log(pctx.articleTagCount),log(pctx.repeatedCardCount),log(pctx.timeTagCount),log(linkedHeads),log(dates),log(total),log(length),
    log(visible.length),log(current.length),current.length/n,length/Math.max(1,total),linkedHeads/n,cards/ns,article/ns,prose/ns,
    count(visible,r=>r.linked)/n,count(visible,r=>r.card)/n,count(visible,line)/n,count(visible,r=>r.b.tag==='h1'),
    count(current,r=>r.b.linkCount)/ns,count(current,r=>r.linked)/ns,count(current,r=>r.control||noise.test(r.t))/ns,
    count(current,r=>r.container)/ns,count(current,r=>r.description)/ns,count(current,r=>r.excluded)/ns,count(current,line)/ns,
    count(current,r=>r.b.tag==='pre'||r.b.tag==='table')/ns,count(current,r=>r.b.tag==='li')/ns,
    sum(current,r=>scores[r.i])/ns,sum(current,r=>body.base[r.i])/ns,log(pctx.maxContiguousProseWords),pctx.overallLinkWordRatio||0,
    log(visible.reduce((top,r)=>Math.max(top,r.t.length),0)),log(current.reduce((top,r)=>Math.max(top,r.t.length),0)),
    count(visible,r=>r.description)/n,count(visible,r=>r.b.tag==='li')/n,log(count(visible,r=>r.b.linkCount))].map(Number);
  const signal=listing||pctx.articleTagCount>=3||linkedHeads>=3||pctx.repeatedCardCount>=3;
  const strong=structured||title&&current.some(r=>lead(r)&&(r.container||r.article)&&!r.card)||
    current.some(r=>r.description&&lead(r))||current.some(r=>r.b.tag==='pre'&&r.scope)||
    current.some(r=>r.container&&source.test(r.t));
  const candidates=[];
  if(withBlocks){
    const first=current[0]?.i??-1,last=current.at(-1)?.i??-1;
    let left=null,j=0;
    for(const r of visible){
      const {i,b,el,t}=r;
      if(r.kept){left=r;j++;continue}
      const right=current[j];
      const prior=rows[i-1],next=rows[i+1];
      const p=[...tags.map(tag=>b.tag===tag),scores[i],body.base[i],log(i),log(rows.length-i),i/rows.length,log(t.length),log(b.wordCount),
        log(b.linkCount),b.linkWordCount/Math.max(1,b.wordCount),log(b.domDepth),r.control,r.excluded,!!r.scope,!!r.container,!!r.article,
        r.card,r.linked,r.prose,r.title,r.description,b.context.inMain,b.context.inHeader,b.context.inAside,b.context.inCode,
        sentence(t),/[，；：、]/.test(t),/[:：]$/.test(t),/\n/.test(t),/https?:\/\//i.test(t),source.test(t),noise.test(t),
        /^(?:[（(]?\d+[.)）、]|第[一二三四五六七八九十\d]+|[一二三四五六七八九十]+、)/.test(t),/\p{Script=Han}/u.test(t),
        /作者|记者|编辑|发布时间|來源|来源/.test(t),/推广|订阅|扫码|優惠|购买|关注|分享/.test(t),
        first>=0&&i>first&&i<last,i<first,i>last,log(current.length),log(visible.length),log(Math.abs(i-head)),title,
        log(pctx.articleTagCount),log(pctx.repeatedCardCount),listing,meta.ogType==='article',body.isArticleProb];
      for(const s of [left,right])p.push(!!s,s?log(Math.abs(s.i-i)):0,!!s&&s.el.parent===el.parent,!!r.scope&&s?.scope===r.scope,!!s?.prose);
      for(const s of [prior,next])p.push(!!s?.kept,!!s?.prose,!!s&&s.b.tag===b.tag,!!s&&el.parent===s.el.parent,s?scores[s.i]:0);
      candidates.push({i,x:p.map(Number)});
    }
  }
  return {x,rows,current,candidates,strong,signal,listing,linkedHeads};
}
