import { precisionInputs } from './zh-precision.js';

const control=/^(?:全站搜[尋索]|搜[索尋]|评论|評論|登录|登入|注册|注册登录|加载中[.…]*|暂无评论|回复|复制|[012](?:\.\d+)?x|举报|分享|返回顶部)$/iu;
const rights=/^(?:免责声明[:：]|凡本报注明|欢迎分享、点赞与留言|增值电信业务经营许可证|版权所有|未经.{1,18}(?:许可|授权|同意)|本文内容来自网络，版权归)/u;
const stop=/^(?:分享|扫一扫|扫码|立即|关注|推荐阅读|相关推荐|为你推荐|相关阅读|往期回顾|广告|关于作者|最近更新|责任编辑|编[辑校]|投稿审核|版权|访问原文|点击|上一篇|下一篇|更多文章|转载|订阅|本文首发|免责声明|我来说两句|评论区|文章标签)/u;
const edge=/^(?:为你推荐|為你推薦|相关阅读|相关文章|相关报道|相关推荐|热门推荐|推荐阅读|猜你喜欢|热门文章|更多新闻)\s*[:：]?$/u;
const complete=/[。！？][”’」』）)]?(?:\s*[（(][^()（）]{1,16}[)）])?$/u;
const closing=/[。！？][”’」』]?[（(][\p{Script=Han}、\s]{2,16}[)）]$/u;
function recommended(r){
  for(const n of [r.el,...r.el.ancestors()]){
    if(n.tag==='main'||n.tag==='body'||n.tag==='html')break;
    if(n.classes().some(c=>!/^(?:hide|no|disable)[_-]/i.test(c)&&/(?:^|[-_])(?:related|recommend|recommended|recommendation|recommendations|promo|sponsored)(?:$|[-_])/i.test(c)))return true;
    if(n===r.container||n===r.article)break;
  }
  return false;
}

const markers=r=>r.b.tag!=='pre'&&!r.b.context.inCode&&(control.test(r.t)||rights.test(r.t)||recommended(r));

export function eligibleBlock(rows,i){
  const r=rows[i];
  if(r.excluded||r.title||r.control||r.card||r.linked||stop.test(r.t)||markers(r))return false;
  if(!/^(?:p|h[2-6]|blockquote|li|dt|dd|figcaption|div|#inline)$/.test(r.b.tag))return false;
  const adjacent=[rows[i-1],rows[i+1]].some(s=>s?.kept&&!s.excluded&&
    (s.el.parent===r.el.parent||r.scope&&s.scope===r.scope));
  return !!(adjacent&&(r.scope||r.description||rows[i-1]?.kept&&rows[i+1]?.kept));
}

export function refineBody(prep,selection,scores,model,classified){
  const info=precisionInputs(prep,selection,Float32Array.from(scores,v=>Math.round(v*10000)/10000),!!model.retain);
  const {rows,current,signal,strong,listing,candidates}=info;
  const keep=new Set(selection);
  const junk=current.length>0&&current.every(r=>r.title||r.control||markers(r))&&current.some(markers);
  if(junk&&!current.some(r=>r.b.linkCount&&!markers(r)))keep.clear();
  const first=rows.find(r=>!r.hidden&&edge.test(r.t));
  if(first&&current.some(r=>r.i<first.i&&r.prose&&r.t.length>=30)){
    for(const r of current){
      if(r.i<=first.i||r.b.tag==='pre'||r.b.tag==='table')continue;
      const list=r.el.ancestors().find(n=>n.tag==='li');
      if(recommended(r)||list&&list.find('a')&&r.el.classes().some(c=>/^(?:ellipsis|line-clamp|text-limit)(?:-|$)/i.test(c)))keep.delete(r.i);
    }
  }
  const probability=model.readable?.run(Float32Array.from(info.x),1)[0];
  const substantial=current.some(r=>/^(?:p|div|blockquote)$/.test(r.b.tag)&&r.t.length>=60&&!r.linked&&/[。！？；，]/.test(r.t));
  const path=(prep.pctx.url||'').replace(/^https?:\/\/[^/]+/i,'').split(/[?#]/)[0];
  const taxonomy=/\/(?:tags?|categor(?:y|ies))\/[^/]/i.test(path)&&prep.pctx.articleTagCount>=3&&info.linkedHeads>=3;
  const index=signal&&!strong&&(!substantial||taxonomy)&&probability<model.readable?.cut;
  if(index)return {ids:[...keep],article:false};
  const readable=!listing&&prep.pctx.articleTagCount<=1&&prep.pctx.repeatedCardCount<3;
  const real=rows.filter(r=>r.prose&&!markers(r)&&!stop.test(r.t)&&r.t.length>=12&&
    (complete.test(r.t)||r.article&&r.container&&/[。！？]/.test(r.t)));
  const main=real.filter(r=>r.article||r.container);
  const title=rows.find(r=>r.title&&/^h[1-3]$/.test(r.b.tag));
  if(title&&readable&&!main.length&&(!classified||junk||!current.length)){
    const groups=new Map();
    for(const r of rows){
      if(r.i<=title.i||r.excluded||r.b.linkCount||!/^(?:第[一二三四五六七八九十百\d]+(?:[章节課课]|单元)|[一二三四五六七八九十\d]+年[级級][上下][册冊])/.test(r.t))continue;
      const next=rows[r.i+1];
      if(!next||next.excluded||!next.b.linkCount||next.b.linkCount<2||markers(next))continue;
      const section=r.el.parent;
      if(section!==next.el.parent&&section!==next.el)continue;
      const root=section.parent;
      if(!groups.has(root))groups.set(root,[]);
      groups.get(root).push(r.i,next.i);
    }
    for(const ids of groups.values())if(ids.length>=6){
      for(const i of ids)keep.add(i);
      for(const r of current)if(markers(r))keep.delete(r.i);
      classified=true;
    }
  }
  if(readable&&title&&main.length&&main.some(r=>r.i>title.i&&r.t.length>=25)&&
      (main.some(r=>r.kept)||current.every(r=>r.title||r.control||markers(r))&&main.length<=3)){
    const region=main.find(r=>r.i>title.i).scope;
    if(!keep.size||junk)for(const r of main)if(r.scope===region&&r.i>title.i)keep.add(r.i);
    if(main.some(r=>keep.has(r.i))&&(prep.meta.ogType==='article'||probability>.98))classified=true;
  }
  const seen=new Set([...keep].map(i=>rows[i].t));
  if(!listing&&keep.size){
    for(const r of rows){
      const p=rows[r.i-1];
      if(r.kept||r.excluded||r.control||r.title||r.linked||r.card||!p?.kept||seen.has(r.t)||stop.test(r.t)||markers(r))continue;
      const quoted=r.el.parent?.tag==='blockquote'&&r.el.parent.parent===p.el.parent&&/[：:]$/.test(p.t);
      const final=r.container&&r.el.parent===p.el.parent&&p.prose&&closing.test(r.t);
      const summary=r.description&&r.article&&p.prose&&r.el.parent===p.el.parent&&/……$/.test(r.t);
      if((quoted||final||summary)&&/^(?:p|div|blockquote)$/.test(r.b.tag)&&(summary||complete.test(r.t))){keep.add(r.i);seen.add(r.t)}
    }
  }
  if(classified&&readable&&model.retain&&keep.size&&candidates.length){
    const eligible=candidates.filter(({i})=>eligibleBlock(rows,i)&&!seen.has(rows[i].t));
    const probs=eligible.length?model.retain.run(Float32Array.from(eligible.flatMap(c=>c.x)),eligible.length):[];
    for(const [j,{i}]of eligible.entries()){
      const r=rows[i];
      if(!(probs[j]>=model.retain.cut)||seen.has(r.t))continue;
      keep.add(i);seen.add(r.t);
    }
  }
  return {ids:[...keep].sort((a,b)=>a-b),article:classified&&keep.size>0};
}
