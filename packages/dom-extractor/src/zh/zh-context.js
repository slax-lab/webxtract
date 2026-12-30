import { removeRepeatedRuns } from './selection.js';

const rules = [
  /购买|下单|加购|戳图|领券|购物车|优惠|折扣|店铺|商城|購買|訂購|優惠/,
  /扫码|二维码|长按|加微信|关注|入群|加群|訂閱|掃碼|訂購/,
  /报名|活动|日程|议程|入场|门票|场地|主办方|報名|活動/,
  /推广|广告|赞助|推廣|廣告|贊助|福利|限时|抽奖/,
  /立即|点此|点击|戳这|戳图|领取|免費領|快来|快去|限時|點擊|👇|⬇/,
  /推荐阅读|相关推荐|相关文章|往期|更多文章|相关阅读|延伸阅读/,
  /测评|评测|对比|体验|开箱|参数|测量|测试|性能/,
  /教程|步骤|操作|安装|示例|配置|命令/,
  /参考|文献|来源|引用|附注|图注|图源|资料|註釋|參考|https?:\/\//,
  /^(?:第[一二三四五六七八九十\d]+|[（(]?[一二三四五六七八九十\d]+[.、)）]|[问答][:：])/,
  /楼|回复|樓|回覆|\bOP\b|小时前|分钟前/,
  /价格|原价|到手|[¥￥]|\d+(?:\.\d+)?元/,
];
const flags = text => rules.map(r=>+r.test(text));
const sum = values => values.reduce((a,b)=>a+b,0);
const tags = ['p','li','table','pre','blockquote','figcaption','#inline','section'];

const visible = blocks => blocks.flatMap((b,i)=>!(b.hidden ?? b.isHidden) && b.text.trim() ? [i] : []);
const round = x => Math.round(x * 10000) / 10000;

const proseRoot = /(?:^|\s)(?:article[-_]?(?:body|content)|post[-_]?(?:body|content)|entry-content|markdown-body|prose|rich_media_content|(?:v_)?news_content|trs_\w*editor\w*|video[-_]desc(?:ription)?[-_]container|content-body|htmlview)(?:\s|$)/i;
const bodyNode = a => a.tag === 'article' || a.attrs.role === 'article' || a.attrs.itemprop === 'articleBody' ||
  proseRoot.test(a.attrs.class || '') || /^(?:articlebody|js_content|article-content|post-content|v_desc)$/i.test(a.attrs.id || '') ||
  a.classes().includes('entry') && a.classes().includes('single');
const boundary = /^(?:阅读原文|更多精彩|相关阅读|相关文章|相关推荐|下一篇|返回首页|评论区|猜你喜欢|往期精选|免责声明|版权声明|联系我们|关注我们|分享本文|帮助改进|Edit this page|Related (?:posts|articles)|See also|Previous |Next )/i;
const auxiliary = /^(?:\s*\d{4}[-年/.]\d{1,2}[-月/.]\d{1,2}日?(?:\s+\d\d?:\d\d(?::\d\d)?)?|(?:责任编辑|责编|校对|审核|编辑|来源|发布时间|发布于|摄影|文章作者|本文作者|文稿|供稿|撰文|记者)\s*[:：|｜].{1,80}|(?:全文|点击)?展开全文|收藏|举报|赞|复制|分享|返回顶部|阅读全文|显示更多)$/u;
const instructional = /(?:习题|練習|练习|示例|挑战|小测|思考题|课后|动手|实战|任务|练一练|小结|总结|附录|注意事项|拓展|示範|examples?|exercises?|challenge|practice)/i;
const callout = /(?:^|[\s_-])(?:callout|admonition|notice|warning|caution|note|tip|alert|important)(?:$|[\s_-])/i;
const chrome = /^(?:上一篇|下一篇|上一页|下一页|相关阅读|延伸阅读|相关文章|相关推荐|热门文章|推荐阅读|往期回顾|(?:责任编辑|作者|来源|广告|公众号|邮箱订阅|网站导航|我的网站导航)\s*[：:]|版权声明|扫码关注|长按识别|点击关注|显示更多$|复制代码$|复制\s+已复制)/;
const excluded = /(?:^|[\s_-])(?:ad|ads|advert|advertisement|sponsor(?:ed)?|toolbar|pagination|recommendations?|related|sidebar|share|sharing|widget|social|subscribe|comments?)(?:$|[\s_-])/i;

export function threadBody(blocks) {
  const posts = new Set(), ids = [];
  const threads=new Map();
  for (const [i,b] of blocks.entries()) {
    if (b.isHidden || b.context.inNav || b.context.inButton || b.context.inFooter || !b.text.trim()) continue;
    const path = [b.element,...b.element.ancestors()];
    const thread=path.find(a=>a.classes().includes('thread-list'));
    if(thread&&path.some(a=>a.classes().includes('user-comment-block'))&&
        !path.some(a=>a.classes().some(c=>/^(?:signature|actions|toolbar|author-info|advertisement|hidden|login-first)$/.test(c)))){
      const entry=path.find(a=>a.tag==='dd'||a.tag==='li');
      if(entry){
        if(!threads.has(thread))threads.set(thread,new Map());
        const entries=threads.get(thread);
        if(!entries.has(entry))entries.set(entry,[]);
        entries.get(entry).push(i);
      }
    }
    const post = path.find(a => a.classes().includes('topic-body') &&
      (a.classes().includes('crawler-post') || /^post[_-]\d+$/.test(a.attrs.id || '')));
    if (!post || path.some(a => a.attrs.role === 'toolbar' || a.classes().includes('post-menu'))) continue;
    posts.add(post);
    ids.push(i);
  }
  for(const entries of threads.values()){
    if(entries.size>=2&&[...entries.keys()].some(a=>a.classes().includes('first-thread')))return [...entries.values()].flat();
  }
  return posts.size >= 2 ? ids : [];
}

export function looksLikeIndex(blocks, selected, pctx, meta, forced) {
  const visible = blocks.filter(b=>!b.isHidden && !b.context.inButton && !b.context.inFooter && !b.context.inNav && b.text.trim());
  const links = visible.filter(b=>b.linkCount && (b.tag==='li' || b.linkWordCount>=b.wordCount*.55));
  const text = selected.map(i=>blocks[i].text).join(' ').trim();
  const matched = visible.some(b=>/^h[12]$/.test(b.tag) && b.text.length>=3 && meta.pageTitle?.includes(b.text));
  const indexPath = /^\/(?:page|archives?|tags?|categor(?:y|ies)|search|topics|series|columns?|lists?)(?:\/|$)/i.test(pctx.url?.replace(/^https?:\/\/[^/]+/i,'').split(/[?#]/)[0] || '');
  const indexTitle = /^(?:分类|标签|文章列表|搜索结果|归档|文章归档|所有文章|最新文章|所有标签|全部文章|首页|目錄|分類)(?:[\s:：|｜-]|$)/u.test(meta.pageTitle || '');
  const cards = pctx.articleTagCount>=3 || pctx.repeatedCardCount>=3;
  const directory = links.length>=4 && links.length>=visible.length*.45;
  const story = visible.some(b=>!b.context.inAside && b.linkWordCount < b.wordCount*.4 &&
    (b.tag==='pre' || b.tag==='table' && b.wordCount>=15 ||
      (b.text.length>=20 && /[。！？]|[，,].{4}/.test(b.text)) ||
      (b.tag==='p' && (matched || b.context.inArticle) && /[。！？\n]/.test(b.text)) ||
      (b.text.length>=8 && /(?:点击下载|第[一二三四五六七八九十\d]+章)/.test(b.text))));
  if (story || meta.jsonldArticles.some(a=>a.isArticleType && a.headline && a.headline===pctx.bestTitleText)) return false;
  if (!text || /^(?:[\d\s./:年月日-]+|首页|下一页|上一篇|更多|登录|注册|菜单|加载中|搜索|导航|返回顶部|分享)$/.test(text)) return true;
  if (selected.every(i=>blocks[i].context.inNav || blocks[i].context.inFooter || blocks[i].context.inButton || blocks[i].isHidden)) return true;
  if ((indexPath || indexTitle) && (cards || directory || forced || links.length>=3)) return true;
  if (matched && !cards || selected.some(i=>blocks[i].context.inArticle && !blocks[i].linkCount && blocks[i].tag==='p')) return false;
  return (directory || cards || links.length>=3 && forced) && (forced || text.length<50 || selected.every(i=>blocks[i].linkCount || /^h[1-6]$/.test(blocks[i].tag)));
}

export function protectBody(blocks, selected, scores) {
  const keep = new Set(selected), sections = new Map();
  for (const [i,b] of blocks.entries()) {
    const c = b.context, text = b.text.trim();
    if (!text || b.isHidden || c.isSrOnly || c.inNav || c.inFooter || c.inButton || b.tag === 'h1') continue;
    const chain = [b.element,...b.element.ancestors()];
    const article = chain.find(bodyNode);
    const exercise = chain.find(a=>/(?:^|\s)(?:tasks?|exercise|challenge|practice)(?:$|\s)/i.test(a.attrs.class||''));
    const scope = article ?? exercise ?? chain.find(a => a.tag === 'main' || a.attrs.role === 'main')
      ?? (b.element.parent?.tag === 'div' ? b.element.parent : null);
    if (!scope || c.inForm && !article) continue;
    if (b.tag !== 'pre' && (chrome.test(text) || boundary.test(text) || auxiliary.test(text))) {
      if (boundary.test(text) && sections.has(scope)) sections.get(scope).push({i,b,text,stop:true});
      continue;
    }
    const parents = chain.slice(0,chain.indexOf(scope)+1);
    const note = parents.find(a => a.attrs.role === 'note' || callout.test(a.attrs.class || ''));
    if ((c.inAside && !note) || c.chromeClassFlags.has('comment') || c.chromeClassFlags.has('related') ||
        (note && /^(?:content_copy|copy|复制代码|复制)$/i.test(text)) ||
        parents.some(a => excluded.test(a.attrs.class || '') || a.attrs['aria-hidden']==='true' || a.attrs.role==='toolbar')) continue;
    const list = parents.find(a => a.tag === 'ul' || a.tag === 'ol' || a.tag === 'dl');
    if (list && b.linkCount && /^\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}\s/.test(text)) continue;
    const linked = b.linkCount > 0 && (b.linkWordCount >= b.wordCount * .65 ||
      (list && b.element.findAll('a').some(a => a.spacedText() === text)));
    const internal = linked && list && b.element.findAll('a').some(a => /^#.+/.test(a.attrs.href || ''));
    const entryList = list && list.parent===scope && scope.classes().includes('entry') && scope.classes().includes('single');
    if (linked && !internal && !entryList && b.tag !== 'pre' && !(b.tag==='table' && text.includes('\n') && b.wordCount>b.linkWordCount)) continue;
    const paragraph = b.tag==='p' && !linked && /[。！？：:]$/.test(text) && !c.inHeader;
    const task = parents.some(a=>/(?:^|[\s_-])(?:tasks?|exercise|challenge|practice)(?:$|[\s_-])/i.test(a.attrs.class||''));
    const strong = keep.has(i) && !linked && (b.tag === 'pre' || b.tag === 'table' ||
      (/^(p|blockquote|div|#inline|li)$/.test(b.tag) && text.length >= 16));
    if (!sections.has(scope)) sections.set(scope,[]);
    sections.get(scope).push({i,b,text,list,note,strong,paragraph,task});
  }
  const explicit = [...sections.keys()].filter(bodyNode);
  for (const [scope,rows] of sections) {
    const anchors = rows.filter(r=>r.strong);
    if (scope.classes().includes('entry') && scope.classes().includes('single')) {
      const first=rows.find(r=>r.b.tag==='p'&&r.text.length>=20&&(keep.has(r.i)||
        explicit.length===1&&r.paragraph&&scores[r.i]>=.5));
      for (const r of rows) {
        if (!first || r.i<first.i) continue;
        if (r.stop || /^(?:Related|分享|更多文章|相关推荐)$/i.test(r.text)) break;
        if (/^(?:p|li|blockquote|figcaption|pre|h[2-6])$/.test(r.b.tag) &&
            (r.b.element.parent===scope || r.list?.parent===scope)) keep.add(r.i);
      }
    }
    const article = bodyNode(scope), main = scope.tag==='main' || scope.attrs.role==='main';
    if (!article && rows.some(r=>r.task && r.paragraph) && rows.some(r=>r.task && (r.b.tag==='pre'||r.list))) {
      for (const r of rows) if (r.task && /^(p|pre|li|table|blockquote|h[2-6])$/.test(r.b.tag)) keep.add(r.i);
      continue;
    }
    if (!anchors.length && article && explicit.length===1 && !scope.context.inAside &&
        rows.some(r=>r.paragraph && r.text.length>=20 ||
          r.b.tag==='div' && r.text.length>=30 && /[。！？]/.test(r.text) && /desc/i.test(scope.attrs.class||''))) {
      for (const r of rows) if (r.paragraph || r.b.tag==='pre' ||
        r.b.tag==='div' && /desc/i.test(scope.attrs.class||'') && /[。！？]/.test(r.text)) keep.add(r.i);
      continue;
    }
    if (!anchors.length || anchors.length<2 && !article) continue;
    let first = anchors[0].i, last = anchors.at(-1).i;
    if (article || main) {
      const leading=rows.filter(r=>r.i<first && r.paragraph && r.text.length>=20 && scores[r.i]>=.1);
      if (leading.length && first-leading.at(-1).i<=3) first=leading[0].i;
      let lesson=false;
      for (const r of rows) {
        if (r.i<=last) continue;
        if (r.stop) break;
        if (/^h[2-6]$/.test(r.b.tag)) lesson=instructional.test(r.text);
        const block=/^(pre|table|blockquote|figcaption)$/.test(r.b.tag);
        if (r.task || lesson && (r.paragraph || r.list || block) ||
            (r.i-last<=3 && (block || r.paragraph && (article || scores[r.i]>=.1)))) last=r.i;
      }
    }
    const inRange = i => i>=first && i<=last;
    const units = new Set();
    for (const r of rows) {
      if (inRange(r.i) || keep.has(r.i)) {
        if (r.list) units.add(r.list);
        if (r.note) units.add(r.note);
      }
    }
    for (let j=0;j<rows.length;j++) {
      const {i,b,text,list,note}=rows[j];
      if (keep.has(i) || rows[j].stop) continue;
      const inside = inRange(i);
      const heading = /^h[2-6]$/.test(b.tag);
      const attached = (list && units.has(list)) || (note && units.has(note));
      const preceding = rows[j-1];
      const conclusion = b.tag === 'p' && preceding?.list && units.has(preceding.list) &&
        preceding.i === i-1 && text.length >= 40 && /[。！？]$/.test(text) && scores[i] >= .1;
      if (!inside && !attached && !conclusion && !(heading && rows[j+1]?.i===first)) continue;
      if (b.tag !== 'pre' && /扫码领取|长按二维码|限时优惠|立即购买|加微信|关注公众号|点击订阅/.test(text)) continue;
      if (heading || attached || /^(p|pre|blockquote|figcaption|table|dt|dd|li)$/.test(b.tag) ||
          (scores[i] >= .1 && /[。！？：:]|\s.{20}/.test(text))) keep.add(i);
    }
  }
  const result = new Set(selected);
  if (keep.size > selected.length) {
    for (const i of removeRepeatedRuns(blocks,[...keep].sort((a,b)=>a-b))) result.add(i);
  }
  for (const [scope,rows] of sections) {
    if (!bodyNode(scope) && scope.tag !== 'main' && scope.attrs.role !== 'main') continue;
    if (!rows.some(r=>r.b.tag==='pre')) continue;
    restoreExamples(rows,scope,result);
  }
  return [...result].sort((a,b)=>a-b);
}

function restoreExamples(rows,scope,keep) {
  const layout = r => r.b.element.ancestors().find(a=>a!==scope && a.classes().some(c=>
    /^(?:mobile|desktop|tablet|print|pc)(?:$|[-_])/i.test(c)));
  let left=-1;
  for (const [j,r] of rows.entries()) {
    if (r.stop) {left=-1;continue}
    if (!keep.has(r.i)) continue;
    if (left>=0 && j>left+1) {
      const previous=rows[left],gap=rows.slice(left+1,j);
      if (gap.some(g=>g.b.tag==='pre') && (previous.b.tag==='pre'||r.b.tag==='pre'||
          /^h[2-6]$/.test(previous.b.tag)||/[:：]$/.test(previous.text)) &&
          r.i-previous.i===j-left && gap.every(g=>/^(pre|p|h[2-6])$/.test(g.b.tag)&&
            (!g.b.linkCount||g.b.tag==='p'&&g.b.linkWordCount<g.b.wordCount*.5)) &&
          layout(r)===layout(previous) && gap.every(g=>layout(g)===layout(previous))) {
        for (const g of gap) keep.add(g.i);
      }
    }
    left=j;
  }
  const last=rows.findLastIndex(r=>keep.has(r.i)&&!r.stop);
  if (last<0 || !rows.slice(0,last+1).some(r=>r.strong)) return;
  const anchor=rows[last];
  for (let j=last+1;j<rows.length;j++) {
    const r=rows[j];
    if (r.stop || r.b.tag==='p' || /^h[1-6]$/.test(r.b.tag)) break;
    if (r.b.tag!=='pre') continue;
    const path=r.b.element.ancestors();
    const example=path.find(a=>/(?:^|[\s_-])(?:playground|sandbox|sandpack|code-editor|example)(?:$|[\s_-])/i.test(a.attrs.class||''));
    if (!example || !path.includes(anchor.b.element.parent) || layout(r)!==layout(anchor)) break;
    keep.add(r.i);
    const next=rows.slice(j+1).find(p=>p.stop || p.b.tag!=='#inline');
    if (next?.paragraph && next.b.element.parent===anchor.b.element.parent) keep.add(next.i);
    break;
  }
}

export function restoreGaps(blocks, selected, base, model) {
  if (selected.length < 2 || !model.context || !model.promo) return selected;
  const ids = visible(blocks);
  const keep = new Set(selected);
  const gaps = [];
  for (let j = 1; j < ids.length - 1; j++) {
    const i = ids[j], b = blocks[i];
    if (keep.has(i) || !keep.has(ids[j-1]) || !keep.has(ids[j+1])) continue;
    if (b.tag === 'h1' || b.context.inNav || b.context.inFooter || b.context.inButton || b.context.chromeClassFlags.has('related')) continue;
    if (b.text.length < 80 && /复制\s+已复制|複製\s+已複製|copy\s+copied/i.test(b.text)) continue;
    gaps.push(j);
  }
  if (!gaps.length) return selected;
  const {context} = features(blocks, base, ids, gaps);
  const x = Float32Array.from(context.flat());
  const scores = model.context.run(x, gaps.length);
  const promos = model.promo.run(x, gaps.length);
  for (let i = 0; i < gaps.length; i++) {
    if (scores[i] > .98 && promos[i] < .1) keep.add(ids[gaps[i]]);
  }
  return [...keep].sort((a,b)=>a-b);
}

export function features(blocks, base, ids = visible(blocks), positions = ids.map((_,i)=>i)) {
  const title = blocks[ids.find(i=>/^h[12]$/.test(blocks[i].tag))]?.text ?? '';
  const rows = ids.map(i=>{
    const b=blocks[i], text=b.text.trim(), cues=flags(text);
    return [Math.log1p(text.length),b.link ?? (b.wordCount?round(b.linkWordCount/b.wordCount):0),base ? round(base[i]) : b.base,
      +(text.length>=40),+/[。！？!?][”」』）]?$/.test(text),+/^h[1-6]$/.test(b.tag),
      ...cues,...tags.map(t=>+(t===b.tag))];
  });
  if(!rows.length) throw Error('No visible text');
  const mean=rows[0].map((_,j)=>sum(rows.map(r=>r[j]))/rows.length);
  const page=[Math.log1p(ids.length),...flags(title),...mean];
  const context=positions.map(i=>{
    const row=rows[i];
    const around=[];
    for(const offset of [-2,-1,1,2]) {
      const next=rows[i+offset];
      around.push(...(next?next.slice(0,18):Array(18).fill(0)));
    }
    return [...page,...row,...around,i/rows.length,Math.log1p(i),Math.log1p(rows.length-i),
      +(blocks[ids[i-1]]?.tag===blocks[ids[i]].tag),+(blocks[ids[i+1]]?.tag===blocks[ids[i]].tag)];
  });
  return {page,context,ids};
}
