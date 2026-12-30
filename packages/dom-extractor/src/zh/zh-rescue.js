const han = /\p{Script=Han}/u;
const marker = /^(?:回复|回覆|举报|舉報|发表评论|發表評論|留言|分享|分享至|关注|關注|复制链接|返回顶部|返回首页|点击下载|下载|下載|展开全文|查看更多|加载中[.…]*|上一[页篇]|下一[页篇]|阅读原文|正文结束|附件列表|(?:序号|编号)\s*标题\s*(?:发布时间|日期))\s*[:：]?$/u;
const rights = /^(?:[©Ⓒ]\s*\d{4}|(?:版权|版權)(?:声明|聲明|所有|归|歸)|本文(?:内容|內容)?(?:来自|來自|转载自|轉載自)[^。！？\n]{0,60}(?:版权归|版權歸)|转载请注明(?:出处|来源)|轉載請註明(?:出處|來源)|(?:未经|未經).{0,30}(?:禁止转载|不得转载|不得轉載))/u;
const metadata = /^(?:(?:本文作者|作者|编辑|編輯|来源|來源|记者|記者|责任编辑|责编|发布时间|发布日期|发布于|浏览|时间|字号|标签|分类)\s*[:：|｜]\s*[^。！？\n]{0,65}|\d{4}\s*[-年./]\s*\d{1,2}(?:\s*[-月./]\s*\d{1,2})?\s*[月日]?(?:\s+\d\d?:\d\d(?::\d\d)?)?)$/u;
const promo = /^(?:扫码|长按|点击关注|扫描二维码|立即购买|加入群聊|推荐阅读|相关阅读|相关文章|相关推荐|熱門文章|热门文章|猜你喜欢|上一篇|下一篇)/u;
const bodyClass = /(?:^|[\s_-])(?:(?:article|post|entry|news|detail|story|rich[-_]?media|markdown)[-_]?(?:body|content|text)|content-body|prose|trs_\w*editor\w*|js_content|htmlview)(?:[\s_-]|$)/i;
const outside = /(?:^|[\s_-])(?:ad|ads|advertisement|promo|sponsored|toolbar|share|sharing|social|sidebar|related|recommended|recommendations?|comments?|pagination|breadcrumb|widget|banner|byline|post-meta|copyright|post-notice|tags|post-card|article-card|teaser|excerpt)(?:[\s_-]|$)/i;
const norm = s => (s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'');
const group = (map,k,i) => {if(!map.has(k))map.set(k,[]);map.get(k).push(i)};
const log = n => Math.log1p(Math.max(0,n));

export function inspectBody(root,blocks,meta,pctx,selected){
  const kept=new Set(selected),groups=new Map();
  const titles=[meta.pageTitle,meta.ogTitle,meta.pageTitleStripped].map(norm).filter(t=>t.length>=2);
  const summaries=root.findAll('meta').filter(n=>/^(?:og:|twitter:)?description$/i.test(n.attrs.property||n.attrs.name||''))
    .map(n=>norm(n.attrs.content)).filter(Boolean);
  let heading=-1;
  const rows=blocks.map((b,i)=>{
    const c=b.context,t=b.text.trim(),el=b.element;
    const hidden=b.isHidden||c.isSrOnly||c.inNav||c.inButton||c.inFooter;
    const control=marker.test(t)||rights.test(t)||metadata.test(t);
    const path=[el,...el.ancestors()];
    const container=path.find(n=>n.attrs.itemprop==='articleBody'||bodyClass.test(`${n.attrs.class||''} ${n.attrs.id||''}`));
    const article=path.find(n=>n.tag==='article'||n.attrs.role==='article');
    const scope=container||article||path.find(n=>n.tag==='main'||n.attrs.role==='main');
    const local=scope?path.slice(0,path.indexOf(scope)+1):path;
    const excluded=hidden||c.inAside||c.inHeader||c.inCode||c.inForm&&!container||local.some(n=>outside.test(n.attrs.class||'')||n.attrs.role==='toolbar')||
      path.some(n=>n.tag==='nav'||n.attrs.role==='navigation'||/(?:^|\s)(?:promo|sponsored|advertisement|comments?|related|sidebar)(?:\s|$)/i.test(n.attrs.class||''));
    const card=!!pctx.blockInCard[i]||path.some(n=>n.tag==='a'&&n.attrs.href);
    const key=norm(t);
    const title=!hidden&&!b.linkCount&&key.length>=2&&titles.some(s=>s===key||key.length>=4&&s.includes(key))&&
      (/^h[1-3]$/.test(b.tag)||/tit|headline/i.test(el.attrs.class||'')||titles.includes(key));
    if(title&&heading<0)heading=i;
    const description=key.length>=6&&summaries.some(s=>s.includes(key)||s.length>=20&&key.startsWith(s));
    const linked=b.linkCount>0&&b.linkWordCount>=b.wordCount*.55;
    const prose=!excluded&&!control&&!title&&!card&&!linked&&!promo.test(t)&&han.test(t)&&
      (b.tag==='p'||b.tag==='blockquote'||(b.tag==='div'||b.tag==='#inline')&&(!!container||description));
    const row={i,b,t,el,hidden,control,excluded,scope,article,container,card,title,description,linked,prose,kept:kept.has(i)};
    if(prose)group(groups,scope||el.parent,row);
    return row;
  });
  return {rows,groups,heading,kept};
}

export function rescueFeatures(info,base,scores){
  const {rows,groups,heading,kept}=info;
  const output=[];
  for(const group of groups.values()){
    const selected=group.filter(r=>r.kept);
    const first=selected[0]?.i??-1,last=selected.at(-1)?.i??-1;
    for(const [j,r] of group.entries()){
      if(r.kept)continue;
      const {b,i,t,el}=r;
      const x=[base[i],scores[i],log(t.length),log(b.wordCount),log(b.linkCount),b.linkWordCount/Math.max(1,b.wordCount),
        b.tag==='p',b.tag==='blockquote',b.tag==='#inline',b.tag==='div',b.context.inMain,!!r.container,!!r.article,r.description,
        /[。！？]/.test(t),/[。！？：:][”」』）)]?$/.test(t),/[：:]$/.test(t),/\n/.test(t),/[，；、]/.test(t),
        /广告|订阅|报名|优惠|关注|转发|版权|下载|购买|分享|推薦|推荐/.test(t),/编辑|来源|作者|记者|责编|发布时间|署名/.test(t),
        /\d{4}[-年./]\d{1,2}/.test(t),/https?:\/\//i.test(t),/^(?:\d+[.、]|[一二三四五六七八九十]+、)/.test(t),
        log(i),log(rows.length-i),i/rows.length,log(b.domDepth),log(kept.size),log(group.length),log(selected.length),
        heading>=0,heading>=0&&i>heading,log(Math.abs(i-heading)),i<first,i>last,first>=0&&i>first&&i<last,
        log(Math.abs(i-first)),log(Math.abs(i-last)),j===0,j===group.length-1];
      for(const neighbor of [rows[i-1],rows[i+1]])x.push(!!neighbor?.kept,!!neighbor?.prose,!!neighbor?.title,!!neighbor?.control,
        neighbor?.el.parent===el.parent,neighbor?.b.tag===b.tag,neighbor?base[neighbor.i]:0,neighbor?scores[neighbor.i]:0);
      output.push({i,x:x.map(Number)});
    }
  }
  return output;
}
