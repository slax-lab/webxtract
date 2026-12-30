const section = /^(?:(?:参考|參考)(?:资料|資料|文献|文獻|链接|連結|連接|来源|來源|书目|書目)?|资料来源|資料來源|引用来源|引用來源|引用链接|引用連結|文献来源|相关论文信息|相關論文資訊|论文(?:原文|全文)?(?:链接|地址|网址)|論文連結|原文链接|原文連結|原文地址|文献链接|项目主页链接|项目链接|DOI|注释|註釋|脚注|腳註|references?|bibliography|sources?|footnotes?|endnotes?|works cited)$/iu;
const related = /^(?:推荐阅读|推荐文章|相关阅读|相关文章|相关推荐|延伸阅读|往期回顾|猜你喜欢|熱門文章|热门文章|更多文章|推薦閱讀|相關閱讀|相關文章|相關推薦|延伸閱讀|猜你喜歡|related (?:articles|posts|stories)|recommended (?:reading|stories)|read next|you may also like)(?:\s*[:：]|\s*$|\n)/iu;
const stop = /^(?:上一篇|下一篇|上一页|下一页|文章作者|本文[由為为]|作者[:：]|责任编辑|发布者|关于作者|关于我们|版权|转载|未经|广告|廣告|扫码|关注我们|点击关注|订阅|打赏|加入我们|分享|留言|评论|版權|關注|訂閱|回到頂部|返回首页|back to top|subscribe|copyright|comments?\b|share\b)/iu;
const footnote = /^(?:fn|footnote|endnote|cite_note|_ftn|ref|bib)[-_:.]?\d/i;
const noteClass = /(?:^|\s)(?:footnotes?|endnotes?|bibliography|references|reference-list|reflist|doc-endnotes|doc-bibliography|doc-biblioentry)(?:\s|$)/i;
const numbered = /^\s*(?:[\[［【]\d+[\]］】]|\d{1,3}[.、)）])/;
const plainUrl = /https?:\/\/[^\s<>"'，。；！？、【】「」《》]+/giu;
const sourceUrls = /^https?:\/\/\S+(?:\s+https?:\/\/\S+)*$/i;
const sentenceEnd = /[。！？][”」』）]?$/u;
const sourceTail = /[。！？][”」』）]?\s*\n\s*(https?:\/\/\S+(?:\s+https?:\/\/\S+)*)$/i;

export function sourceLines(block, next) {
  const text = block.text.trim();
  if (text.length < 60) return null;
  if (block.tag === '#inline' && next && next.element === block.element && !next.isHidden &&
      sentenceEnd.test(text) && sourceUrls.test(next.text.trim())) return next;
  if (text.includes('\n') && sourceTail.test(text)) return block;
  return null;
}

export function resolve(raw, base) {
  const href = raw?.trim();
  if (!href || href.startsWith('#')) return null;
  try {
    const url = /^https?:\/\//i.test(href) ? new URL(href) : new URL(href, base || undefined);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}

export function* anchors(block) {
  const wrapper = block.element?.ancestors().find(a => a.tag === 'a' && a.attrs.href);
  if (wrapper && !wrapper.context.isHidden && wrapper.attrs.role !== 'doc-backlink' && !/backref|backlink/.test(wrapper.attrs.class || '')) yield wrapper;
  for (const node of block.nodes) {
    if (typeof node === 'string') continue;
    for (const a of node.findAll('a')) {
      if (a.context.isHidden || a.attrs.role === 'doc-backlink' || /backref|backlink/.test(a.attrs.class || '')) continue;
      yield a;
    }
  }
}

function urls(block, base) {
  const links = new Map();
  for (const a of anchors(block)) {
    const url = resolve(a.attrs.href, base);
    if (url) links.set(url, a.spacedText() || url);
  }
  if (!links.size) {
    for (const match of block.text.matchAll(plainUrl)) {
      const url = resolve(match[0].replace(/[.,;:）]+$/, '').replace(/\)$/, (end) => match[0].includes('(') ? end : ''), base);
      if (url) links.set(url, url);
    }
  }
  return links;
}

// A heading starts a local run, not a permanent switch: news digests can
// contain a separate source list for each item, followed by more prose.
export function selectReferences(blocks, selected, base) {
  const keep = new Set(selected), found = new Map(), cited = new Set();
  for (const i of selected) {
    const b = blocks[i];
    if (!b.linkCount || b.tag === 'pre') continue;
    for (const node of b.nodes) {
      if (typeof node === 'string') continue;
      for (const a of node.findAll('a')) {
        const href = a.attrs.href || '';
        if (href.startsWith('#') && (footnote.test(href.slice(1)) || a.attrs.role === 'doc-noteref' || a.parent?.tag === 'sup')) cited.add(href.slice(1));
      }
    }
  }
  let heading = -1, list = null, skipping = false, prose = false;
  let scope = null;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], text = b.text.trim(), el = b.element;
    if (b.isHidden) {
      if (heading >= 0 || skipping) keep.delete(i);
      continue;
    }
    if (b.context.inNav || b.context.inCode || b.tag === 'pre' || b.context.chromeClassFlags.has('comment')) {
      heading = -1;
      skipping = false;
      continue;
    }
    const title = text.replace(/[\s#：:]+$/u, '');
    const inline = text.match(/^([^：:\n]{1,18})[:：]\s*\S/);
    const starts = section.test(title) && !(el.tag === 'a' && el.attrs.href?.startsWith('#'));
    const sameLine = inline && section.test(inline[1].trim());
    const next = blocks[i + 1];
    const lead = sameLine && !prose && /^(?:原文链接|原文連結|论文链接|論文連結)$/u.test(inline[1].trim()) &&
      b.tag==='p' && b.linkCount && keep.has(i+1) && next?.tag==='p' && next.text.length>=20 &&
      (el.parent===next.element.parent || el.parent?.tag==='blockquote' && el.parent.parent===next.element.parent);
    if ((prose || lead) && (starts || sameLine)) {
      if ([el,...el.ancestors()].some(n=>n.tag!=='html'&&n.tag!=='body'&&n.classes().some(c=>/^(?:related|recommendations?|sponsored|promo|sidebar|ads?)(?:$|[-_])/i.test(c)))) {
        heading = -1;
        continue;
      }
      const container = el.ancestors().find(a => a.tag === 'article' || /(?:^|\s)(?:post-content|entry-content|article-body)(?:[-_\s]|$)/i.test(a.attrs.class || ''));
      if (scope && container && container !== scope && !container.ancestors().includes(scope)) {
        heading = -1;
        continue;
      }
      if (lead) prose=true;
      scope ??= container;
      heading = i;
      skipping = false;
      list = null;
      if (starts) continue;
    } else if ((prose || b.context.chromeClassFlags.has('related')) && related.test(text)) {
      skipping = true;
      heading = -1;
      keep.delete(i);
      continue;
    }
    if (skipping) {
      if ((b.linkCount && (b.tag === 'li' || b.linkWordCount >= b.wordCount * 0.65 || /^h[2-6]$/.test(b.tag))) || /^(展开更多|展開更多|收起全部)$/.test(text)) {
        keep.delete(i);
        continue;
      }
      skipping = false;
    }
    if (keep.has(i) && text.length >= 20 && !/^h[1-6]$/.test(b.tag) && b.linkWordCount < b.wordCount * 0.5) prose = true;
    if (!prose) continue;
    if (heading >= 0 && /^(?:展开更多|展開更多|show more)$/i.test(text)) continue;
    if (/^h[1-6]$/.test(b.tag) && !sameLine || stop.test(text) || b.context.chromeClassFlags.has('related')) {
      heading = -1;
      continue;
    }
    const previous = blocks[i - 1];
    const sourceLine = keep.has(i - 1) && sourceLines(previous, b) === b;
    const tail = keep.has(i) && heading < 0 && text.length >= 60 && text.match(sourceTail)?.[1];
    if (tail) {
      for (const [url, label] of urls({ nodes: [], text: tail }, base)) {
        if (!found.has(url)) found.set(url, { url, text: label, blockId: b.blockId });
      }
    }
    if (heading < 0 && !b.linkCount && !/https?:\/\//i.test(text)) continue;
    const path = [el, ...el.ancestors()];
    const parentList = path.find(a => a.tag === 'ol' || a.tag === 'ul');
    if (heading >= 0 && list && parentList !== list) heading = -1;
    const note = path.some(a => cited.has(a.attrs.id) || noteClass.test([a.attrs.class, a.attrs.id, a.attrs.role].join(' ')));
    if (heading < 0 && !note && !sourceLine) continue;
    const links = urls(b, base);
    if (!links.size && !parentList && !numbered.test(text) && !note) {
      heading = -1;
      continue;
    }
    if (heading >= 0) list = parentList;
    if (!links.size && b.linkCount && !note) continue;
    if (sameLine) heading = -1;
    if (heading >= 0) keep.add(heading);
    keep.add(i);
    for (const [url, label] of links) {
      if (!found.has(url)) found.set(url, { url, text: label, blockId: b.blockId });
    }
  }
  const indices = [...keep].sort((a, b) => a - b);
  const inline = new Map();
  for (const i of indices) {
    const b = blocks[i];
    if (!b.linkCount || b.isHidden || b.context.inNav || b.context.inCode || b.tag === 'pre' || b.context.chromeClassFlags.has('related')) continue;
    for (const a of anchors(b)) {
      if (a.context.inNav || a.context.chromeClassFlags.has('related') || /\bsponsored\b/i.test(a.attrs.rel || '')) continue;
      const url = resolve(a.attrs.href, base);
      if (!url || found.has(url) || inline.has(url)) continue;
      const text = b.fileLabels?.get(url) || a.spacedText();
      if (text) inline.set(url, { url, text, blockId: b.blockId });
    }
  }
  return { indices, references: [...found.values()], inlineLinks: [...inline.values()] };
}
