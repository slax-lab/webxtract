// Chinese page detection and the inputs of the Chinese body model.
// Each row is the original body score, the original span score, the 467
// body features and ZH_DIM Chinese text features.

import { sourceLines } from './references.js';

export const ZH_DIM = 31;
export const ZH_ROW = 2 + 467 + ZH_DIM;

const HAN = /\p{Script=Han}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const LATIN_WORD = /[A-Za-z]+/g;
const ZH_PUNCT = /[，。！？；：、“”‘’（）《》…—]/g;
const SENTENCE_END = /[。！？!?]/g;

const SIGNALS = [
  /关注|扫码|二维码|长按|蓝字|星标|置顶|公众号|视频号|小程序|加微信|进群|社群|订阅/,
  /点赞|在看|转发|分享|收藏|留言|评论区|赞赏|打赏|一键三连/,
  /推荐阅读|相关阅读|延伸阅读|往期|精彩回顾|猜你喜欢|热门文章|更多文章|相关文章|热文|推荐文章|阅读原文|点击阅读/,
  /^(?:来源|本文来源|原标题|转载|编辑|责编|责任编辑|审核|校对|作者|撰文|记者|特约记者|通讯员|排版|美编|出品|策划|监制|统筹|供稿|题图|图片来源|文\s*[|｜/:：]|图\s*[|｜/:：])/,
  /版权|未经授权|禁止转载|侵权|免责声明|仅供参考|不构成投资建议|联系删除/,
  /广告|推广|赞助|优惠|折扣|下单|购买|领取|报名|课程|限时|福利|抽奖|立即|免费送/,
];
const DATE_ONLY = /^\s*(?:\d{4}\s*[-年/.]\s*\d{1,2}\s*[-月/.]\s*\d{1,2}\s*日?)(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*$/;
const CAPTION = /^[▲△▼↑↓]|图片来源|图源|摄影|供图|^图\s*\d|^\s*图[:：]/;
const ARROWS = /[▲△▼▽↑↓→←👇👆☝️✅❤️⭐🔥]/gu;
const URL = /https?:\/\/|www\./;
// Forum threads keep their replies. These recognise the thread URL, a reply
// container and the author, time and floor line that opens most replies.
export const FORUM_URL = /\/t\/\d+|\/thread|\/topic|\/discuss|bbs\.|forum|tieba\.baidu|nga\.cn|\/question\/\d+/i;
const REPLY_BOX = /(?:^|[\s_-])(?:r_\d+|reply|replies|comment|post-?item|floor|cell)(?:$|[\s_-])/i;
const REPLY_HEAD = /(?:\d+\s*(?:秒|分钟|小时|天|个月|年)前|刚刚|\d+\s*楼|#\d+\b|\bOP\b)/;

const count = (text, re) => (text.match(re) || []).length;

function norm(text) {
  return (text || "").replace(/[\s\p{P}\p{S}]+/gu, "");
}

// Count script use in the likely article region. Code is excluded because
// Chinese technical writing often quotes long English identifiers.
export function isChinesePage(blocks, base) {
  let han = 0, kana = 0, latin = 0;
  const strong = blocks.some((b, i) => base[i] >= 0.3 && !b.isHidden);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.isHidden || b.context.inNav || b.context.inCode || b.tag === "pre") continue;
    if (strong && base[i] < 0.3) continue;
    const t = b.text.slice(0, 4000);
    han += count(t, HAN);
    kana += count(t, KANA);
    latin += count(t, LATIN_WORD);
  }
  return han >= 40 && kana < 0.05 * han && han >= 1.5 * latin;
}

export function blogCredit(blocks, meta, heading) {
  const title = blocks[heading];
  if (!title || title.isHidden || !/^h[12]$/.test(title.tag) || !title.element.ancestors().some(a => a.attrs.id === 'articlebody')) return null;
  const index = blocks.findIndex(b => !b.isHidden && b.element.classes().includes('info_nm') &&
    b.text.length <= 48 && /\p{L}/u.test(b.text) && meta.pageTitle?.includes(`_${b.text}_`));
  return index >= 0 ? { names: [blocks[index].text], index } : null;
}

export function structuredBody(blocks, meta, heading) {
  const title = blocks[heading];
  if (!title || title.isHidden || !/^h[12]$/.test(title.tag) || !meta.pageTitle?.includes(title.text) ||
      !/\p{Script=Han}/u.test(title.text)) return null;
  const post = title.element.ancestors().find(a => a.attrs.id === 'articlebody');
  if (post) {
    const containers = post.findAll('div').filter(a => a.classes().some(c => c === 'articalContent' || c === 'BNE_cont'));
    if (containers.length !== 1) return null;
    const container = containers[0];
    const author = blogCredit(blocks, meta, heading)?.names[0];
    const indices = [];
    for (let i = heading + 1; i < blocks.length; i++) {
      const b = blocks[i], text = b.text.trim();
      if (b.element !== container && !b.element.ancestors().includes(container)) continue;
      if (b.isHidden || b.context.inNav || b.context.chromeClassFlags.has('related') || !text || norm(text) === norm(title.text)) continue;
      if (!norm(text) || text === author || /^[\p{L}·]{2,12}\s*\/\s*文$/u.test(text)) continue;
      if (/^(?:[（(]?点击(?:进入|查看大图)|扫码|欢迎关注|VIP群|文\s*[\/｜|：:]|作者[：:]|相关推荐|相关阅读)/i.test(text)) continue;
      indices.push(i);
    }
    const prose = indices.filter(i => !blocks[i].linkCount).map(i => blocks[i].text).join('');
    return count(prose, HAN) >= 20 && (indices.length >= 2 || /[。！？]/.test(prose)) ? indices : null;
  }
  const next = blocks[heading + 1];
  if (next?.tag === 'table' && !next.isHidden && !next.linkCount && count(next.text, HAN) >= 100) {
    const section = next.element.ancestors().find(a => a.classes().includes('article-content'));
    const article = title.element.ancestors().find(a => a.tag === 'article');
    if (section && article && section.ancestors().includes(article)) {
      return blocks.flatMap((b,i) => !b.isHidden && !b.context.inNav && !b.context.chromeClassFlags.has('related') &&
        b.element.ancestors().includes(section) && (b.tag === 'p' || b.tag === 'table') ? [i] : []);
    }
  }
  if (title.tag !== 'h1' || !blocks.some(b => b.tag === 'table')) return null;
  const posts = [], replies = [];
  for (let i = heading + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.isHidden || b.context.inNav) continue;
    const path = [b.element, ...b.element.ancestors()];
    if (path.some(a => a.classes().includes('topic_content'))) posts.push(i);
    else if (/^第\s*\d+\s*条附言/.test(b.text) && path.some(a => a.classes().includes('subtle'))) posts.push(i);
    else if (b.tag === 'table' && path.some(a => a.attrs.id === 'topic-replies') &&
             path.some(a => /^r_\d+$/.test(a.attrs.id)) &&
             b.element.findAll('div').some(a => !a.context.isHidden && a.classes().includes('reply_content'))) replies.push(i);
  }
  return posts.length && replies.length ? [...posts, ...replies] : null;
}

export function shortNews(blocks, meta, heading) {
  const title = blocks[heading];
  if (!title || title.isHidden || !/^h[12]$/.test(title.tag) || !meta.pageTitle?.includes(title.text) ||
      !/发表于|發表於/.test(blocks[heading + 1]?.text || '')) return -1;
  for (let i = heading + 2; i < Math.min(blocks.length, heading + 5); i++) {
    const b = blocks[i];
    if (!b.isHidden && !b.context.inNav && !b.context.inCode && !b.context.chromeClassFlags.has('related') &&
        sourceLines(b, blocks[i + 1]) && /[。！？].+[。！？]/u.test(b.text) && count(b.text, HAN) >= 40) return i;
  }
  return -1;
}

const nonAuthor = /^(?:null|undefined|n\/a|admin|editor|anonymous|unknown|佚名|匿名|本站|编辑部|编辑|责任编辑|图片|供图|摄影|来源|字号|字体|字词|时讯|(?:a\s+){2,}a)$/iu;
const roleEnd = /\s*(?:[；;]|(?:编辑|編輯|校对|摄影|圖片|图片|供图|审核|责编|责任编辑|来源|來源|发布时间|时间|日期|浏览量|阅读量|點閱|图)\s*[:：|｜／/]|\s+\d{4}[-年/.])/u;

export function weakCredit(name,meta,blocks) {
  if (nonAuthor.test(name.trim())) return true;
  const site = norm(name).toLowerCase();
  const publisher = site===norm(meta.ogSiteName).toLowerCase() || /(?:新闻网|新闻客户端|新闻中心|报社|通讯社|日报|新闻社|新聞網|新聞中心|新闻)$/.test(name);
  const person = meta.jsonldArticles.some(a=>a.isArticleType && a.authors.some(p=>p.entityType==='Person' && p.name===name));
  if (publisher && !person && !blocks.some(b=>!b.isHidden && b.text.includes(name) &&
      (/(?:^|\s)(?:作者|撰文|撰稿)\s*[:：|｜]/.test(b.text) || b.context.extractionClassFlags.has('author')))) return true;
  if (name.length<2 || name.length>32) return false;
  const roles=blocks.filter(b=>!b.isHidden && !b.context.inNav && b.text.includes(name) && b.text.length<=180);
  return roles.some(b=>/(?:编辑|編輯|责任编辑|责编|审核|校对|摄影)\s*[:：]?\s*$/u.test(b.text.split(name)[0])) &&
    !roles.some(b=>/(?:作者|记者|記者|撰稿|撰文|文字)\s*[:：|｜]?\s*$/u.test(b.text.split(name)[0]));
}

export function chineseCredit(blocks, meta, heading, article) {
  const valid = name => name && name.length <= 48 && /\p{L}/u.test(name) &&
    !/https?:|[@<>。！？]/i.test(name) && !nonAuthor.test(name);
  if (heading != null && heading >= 0) {
    for (let i = heading + 1; i < Math.min(blocks.length, heading + 8); i++) {
      const b = blocks[i];
      if (b.isHidden || b.context.inNav || b.context.inCode || b.context.chromeClassFlags.has('comment')) continue;
      if (/^h[1-6]$/.test(b.tag)) break;
      if (b.text.length > 120 && !b.context.inHeader) break;
      const text = b.text.trim();
      const profile = text.match(/^([\p{L}\d_.-]{2,32})(?:\([\w.-]+\))?\s+(?:[^\n]{0,18}\n發文[:：]|[@·]\s*\d{4}[-/.]\d|\d{4}\s*年\s*\d+\s*月\s*\d+\s*日\s*\d+:\d+\s+1$)/u);
      if (profile && i===heading+1 && valid(profile[1])) return {names:[profile[1]],index:i,explicit:true};
      const by = text.match(/^(?:(?:撰文|作者|文|记者|記者)\s*[:：|｜/]|Author,|(?:[\p{Script=Han}]{2,8})(?:记者|記者)[|｜])\s*(.+)$/iu);
      const authorList = b.tag === 'li' && b.element.parent?.classes().includes('author');
      const address = b.tag === 'address' && b.element.parent?.classes().includes('byline');
      const posted = text.match(/^([^()\s]{1,32})\s*\(\d+\)\s*(?:发表于|發表於)\s*\d{4}年/u);
      let name = by?.[1] ?? posted?.[1] ?? (authorList || address ? text : null);
      if (!name && i <= heading + 3 && b.linkCount) {
        for (const node of b.nodes) {
          if (typeof node === 'string') continue;
          const anchor = node.findAll('a').find(a => {
            if (a.context.isHidden || !valid(a.spacedText())) return false;
            const label = a.spacedText();
            return a.attrs.rel?.split(/\s+/).includes('author') || a.classes().includes('author') ||
              (b.context.inHeader && text.startsWith(label + ' 评论 ') && /\/people\//.test(a.attrs.href || '')) ||
              (text.startsWith('原创新闻 ' + label) && /·\s*来源[:：]/.test(text));
          });
          if (anchor) { name = anchor.spacedText(); break; }
        }
      }
      name = name?.split(roleEnd)[0].replace(/[\s|｜，,]+$/u,'');
      if (valid(name) && !/(?:责编|编辑|校对|审核|發布|发布|\d{4}[-年])/.test(name)) {
        const names = name.split(/\s*[、,，&]\s*/).filter(valid);
        if (names.length) return { names, index: i, explicit: Boolean(by || address || posted) };
      }
    }
  }
  const credits = new Map();
  for (const [index,b] of blocks.entries()) {
    if (b.isHidden || b.context.inNav || b.context.inButton || b.context.inCode || b.context.inFooter ||
        b.context.chromeClassFlags.has('related') || b.context.chromeClassFlags.has('comment')) continue;
    const lead = b.text.slice(0,180).match(/^(?:[^。！？\n]{0,55}(?:讯|訊|电|電)\s*)?[（(【]\s*(?:本报|本報|特约|实习|学生)?(?:记者|記者|通讯员|通訊員|撰文|文)\s*[:：/／]?\s*([^）)】\n]{2,64})[）)】]/u);
    const match = lead ?? (b.text.length<=240 && b.text.match(/(?:^|[\s|｜【（(])(?:本文作者|文章作者|原文作者|作者|记者|記者|撰文|撰稿|文字|采写|採寫|执笔|執筆|文稿|文)\s*[:：|｜／/]\s*([^\n】）)｜|]+)/u));
    if (!match) continue;
    const line = match[1].split(roleEnd)[0].replace(/\s+(?:通讯员|记者|記者|通訊員)\s*/gu,'、').trim();
    if (!lead && /(?:本文作者|文章作者|作者)\s*[:：|｜]/u.test(b.text) && /^[\p{L}\d_.-]{2,24}$/u.test(line) && valid(line)) {
      credits.set(line,{names:[line],index,explicit:true});
      continue;
    }
    const names = line.split(/\s*[,，、]\s*|\s+/u);
    if (names.length > 12 || !names.every(n => valid(n) && /^[\p{Script=Han}]{2,4}$/u.test(n) &&
        !/编辑|记者|来源|作者|供稿|通讯|中心|学院|学校|大学|工作室|团队|管理|官方|新闻|日报|佚名|不详|原创/.test(n))) continue;
    credits.set(names.join('、'),{names,index,explicit:true});
  }
  if (credits.size === 1) return credits.values().next().value;
  const people = article?.authors?.filter(a => a.entityType === 'Person' && valid(a.name)).map(a => a.name);
  if (people?.length) return { names: [...new Set(people)], index: -1 };
  const names = meta.metaAuthors.filter(a => a.inHead && !a.isUrl &&
    /^(?:author|article:author|dc.creator)$/.test(a.sourceKey) && valid(a.value)).map(a => a.value);
  return { names: [...new Set(names)], index: -1 };
}

export function zhFeatures(blocks, base, meta, pctx) {
  const n = blocks.length;
  const out = new Float32Array(n * ZH_DIM);
  const hans = blocks.map((b) => (b.isHidden ? 0 : count(b.text, HAN)));
  const total = hans.reduce((a, b) => a + b, 0) || 1;
  const titles = new Set(
    [meta?.ogTitle, meta?.pageTitleStripped, meta?.twitterTitle, pctx?.bestTitleText]
      .map(norm)
      .filter((t) => t.length >= 4),
  );
  const seen = new Map();
  for (const b of blocks) {
    const k = norm(b.text);
    if (k.length >= 6) seen.set(k, (seen.get(k) || 0) + 1);
  }
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) {
    if (base[i] >= 0.8) {
      if (first < 0) first = i;
      last = i;
    }
  }
  let pageChars = 0;
  for (const b of blocks) if (!b.isHidden) pageChars += b.text.replace(/\s/g, "").length;
  const pageHan = total / (pageChars || 1);
  const signals = blocks.map((b) => SIGNALS.map((re) => +re.test(b.text.slice(0, 600))));
  const forumUrl = +FORUM_URL.test(pctx?.url || "");
  const replyBox = blocks.map((b) =>
    +[b.element, ...b.element.ancestors().slice(0, 3)].some((a) =>
      REPLY_BOX.test(`${a.attrs.class || ""} ${a.attrs.id || ""}`)));
  const replyHead = blocks.map((b) => +REPLY_HEAD.test(b.text.slice(0, 80)));
  const replies = replyHead.reduce((s, v, i) => s + (v & replyBox[i]), 0);

  let cum = 0;
  for (let i = 0; i < n; i++) {
    const b = blocks[i], t = b.text, o = i * ZH_DIM;
    const chars = t.replace(/\s/g, "").length || 1;
    const k = norm(t);
    const gap = (a) => (a < 0 ? 1 : Math.min(Math.abs(i - a), 50) / 50);
    const f = [
      hans[i] / chars,
      Math.log1p(hans[i]),
      count(t, ZH_PUNCT) / chars,
      Math.log1p(count(t, SENTENCE_END)),
      +/[。！？!?”」』）)]$/.test(t.trim()),
      ...signals[i],
      +DATE_ONLY.test(t),
      +(chars < 20),
      +titles.has(k),
      cum / total,
      hans[i] / total,
      pageHan,
      +(first >= 0 && i < first),
      +(last >= 0 && i > last),
      gap(first),
      gap(last),
      base[i - 1] || 0,
      base[i + 1] || 0,
      +/[:：]$/.test(t.trim()),
      +URL.test(t),
      count(t, ARROWS) / chars,
      +CAPTION.test(t),
      Math.min((seen.get(k) || 1) - 1, 5) / 5,
      forumUrl + Math.min(replies, 20) / 10,
      replyBox[i],
      replyHead[i],
    ];
    cum += hans[i];
    out.set(f, o);
  }
  return out;
}

export function zhRows(blocks, body, meta, pctx) {
  const n = blocks.length;
  const z = zhFeatures(blocks, body.base, meta, pctx);
  const rows = new Float32Array(n * ZH_ROW);
  for (let i = 0; i < n; i++) {
    const o = i * ZH_ROW;
    rows[o] = body.base[i];
    rows[o + 1] = body.edge[i];
    rows.set(body.features.subarray(467 * i, 467 * (i + 1)), o + 2);
    rows.set(z.subarray(i * ZH_DIM, (i + 1) * ZH_DIM), o + 469);
  }
  return rows;
}
