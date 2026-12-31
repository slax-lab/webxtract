import { trimPage } from "./prune.js";
import { validateYmd } from "./dates.js";
import { selectReferences } from "./references.js";
import { renderRich } from "./rich.js";
import { looksLikeIndex, protectBody, restoreGaps, threadBody } from "./zh-context.js";
import { recoverBody } from "./zh-recovery.js";
import { refineBody } from "./zh-refine.js";
import { candidates as creditCandidates, rankCredit } from "./zh-author.js";
import {
  attachStage1AuthorFeatures,
  buildPageContext,
  extractAuthorCandidates,
  extractBodyFeatures,
  extractDateCandidates,
  extractTitleCandidates,
} from "./candidates.js";
import { extractBlocks, parseHtml } from "./html-tree.js";
import {
  runAuthorHybrid,
  runBodyHybrid,
  runDateHybrid,
  runRanker,
  zhModel,
} from "./compact.js";
import { blogCredit, chineseCredit, FORUM_URL, isChinesePage, shortNews, structuredBody, weakCredit, zhRows } from "./zh.js";
import { chooseBlocks, bodyTextOf } from "./selection.js";
import { extractMetadata } from "./metadata.js";

function round4(v) {
  return Number.isFinite(v)
    ? Math.round(Math.max(0, Math.min(1, v)) * 10_000) / 10_000
    : 0;
}

// Parsing and the body forests. Training export calls this too, so the
// Chinese model learns from exactly the inputs it sees at inference.
export function prepareBody(html, bundle, url) {
  const root = parseHtml(trimPage(html, Boolean(bundle.zh === undefined ? zhModel() : bundle.zh)));
  return scoreBody(root, extractBlocks(root), bundle, url);
}

function scoreBody(root, blocks, bundle, url) {
  // Estimate prose length for scripts that typically omit word separators.
  let segmenter;
  for (const b of blocks) {
    if (b.text.length < 10 || b.wordCount * 6 > b.text.length ||
        !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{4}/u.test(b.text)) continue;
    segmenter ??= new Intl.Segmenter("und", { granularity: "word" });
    let count = 0;
    for (const part of segmenter.segment(b.text.slice(0, 8192))) if (part.isWordLike) count++;
    b.wordCount = Math.max(count, b.wordCount);
  }
  const meta = extractMetadata(root);
  const pctx = buildPageContext(root, blocks, meta, url);

  const bi = extractBodyFeatures(root, blocks, meta, url, pctx);
  const body = runBodyHybrid(
    bundle,
    bi.blockFeatures,
    bi.blockTextTokens,
    bi.pageFeatures,
    blocks.length,
    blocks,
  );
  return { root, blocks, meta, pctx, body };
}

// Old news templates can wrap the entire story in a layout table or close
// <html> before the story. Only retry a rejected page with a corroborated title.
function recoverRegion({ root, blocks, meta }) {
  const headingMatches = text => text.length >= 5 && /\p{Script=Han}/u.test(text) &&
    [meta.pageTitle, meta.ogTitle].some(t => t?.includes(text));
  const enoughText = items => items.filter(b => b.tag === 'p' && !b.isHidden &&
    !b.context.inNav && !b.linkCount && b.text.length >= 35 && /[。！？]/.test(b.text)).length >= 2;
  if (blocks.length<=8) {
    for (const b of blocks) {
      if (b.tag!=='table'||b.isHidden||b.context.inNav||!/(?:发稿时间|发布时间|发布日期|發佈時間)\s*[:：]/u.test(b.text)) continue;
      const tables=b.element.findAll('table');
      for (const table of tables.slice(1)) {
        if (table.context.isHidden || table.findAll('table').length!==1) continue;
        const cells=table.findAll('td').filter(n=>!n.context.isHidden&&n.spacedText());
        const title=cells.findIndex(c=>!c.find('a')&&headingMatches(c.spacedText().split(/\s+——/)[0]));
        if (title<0 || !cells[title+2]) continue;
        const line=cells[title+1].spacedText();
        const stamp=line.match(/(?:发稿时间|发布时间|发布日期|發佈時間)\s*[:：]\s*((\d{4})[-/.](\d{1,2})[-/.](\d{1,2}))/u);
        if (!stamp) continue;
        const published=validateYmd(+stamp[2],+stamp[3],+stamp[4]);
        const parts=extractBlocks(root,cells[title+2]).filter(p=>!p.isHidden&&!p.context.inNav&&!p.context.inButton&&p.tag==='p');
        const prose=parts.filter(p=>!p.linkCount&&/[。！？\n]/.test(p.text));
        const gallery=parts.length===1&&parts[0].text.includes('\n')&&cells[title+2].findAll('img').length>=3;
        if (!published || !prose.length || (!gallery&&(parts.length<2||prose.reduce((n,p)=>n+p.text.length,0)<40))) continue;
        const h=extractBlocks(root,cells[title])[0];
        if (!h) continue;
        h.tag='h1';h.text=cells[title].spacedText();h.charCount=h.text.length;
        parts.unshift(h);parts.forEach((p,i)=>{p.blockId=i});
        return {parts,title:h.text,published,raw:stamp[1],authors:[]};
      }
    }
  }
  for (const block of blocks) {
    if (block.tag !== 'table' || block.isHidden || block.context.inNav) continue;
    const credit = block.text.match(/^作者[：:]\s*(.{1,60}?)\s*来源[：:].{1,80}?发布时间[：:]\s*((\d{4})[-/.](\d{1,2})[-/.](\d{1,2}))/);
    if (!credit) continue;
    const published = validateYmd(+credit[3], +credit[4], +credit[5]);
    if (!published) continue;
    for (const cell of block.element.findAll('td')) {
      const title = cell.spacedText();
      if (cell.context.isHidden || !headingMatches(title)) continue;
      const headingTable = cell.ancestors().find(a => a.tag === 'table');
      const region = headingTable?.parent;
      if (!region || headingTable === block.element || region.find('table') !== headingTable) continue;
      const parts = extractBlocks(root, region);
      if (!enoughText(parts) || parts[0]?.element !== headingTable) continue;
      parts[0].tag = 'h1';
      parts[0].text = title;
      parts[0].charCount = title.length;
      return { parts, title, published, raw: credit[2], authors: credit[1].trim().split(/\s*[、,，]\s*/).filter(Boolean) };
    }
  }
  for (const h of root.findAll('h1')) {
    if (h.context.isHidden || !headingMatches(h.spacedText()) || h.ancestors().some(a => a.tag === 'body')) continue;
    const region = h.ancestors().find(a => a.tag === 'article' || a.classes().includes('article'));
    if (!region || region.findAll('h1').length !== 1) continue;
    const parts = extractBlocks(root, region);
    if (enoughText(parts)) {
      const credit = parts.slice(0, 8).find(b => !b.isHidden && /^新华社记者\s*[\p{Script=Han}]{2,4}(?:、[\p{Script=Han}]{2,4})*$/u.test(b.text));
      return { parts, title: h.spacedText(), authors: credit?.text.slice(5).trim().split('、') };
    }
  }
  return null;
}

export function extractWithBundle(html, bundle, options = {}) {
  const url = options?.url ?? null;
  const initial = prepareBody(html, bundle, url);
  const recovered = initial.body.isArticleProb < (bundle.manifest.thresholds?.is_article ?? 0.5)
    ? recoverRegion(initial) : null;
  const { root, blocks, meta, pctx, body } = recovered
    ? scoreBody(initial.root, recovered.parts, bundle, url) : initial;
  const { base, isArticleProb } = body;
  let { blockProbs, span } = body;

  const thresholds = bundle.manifest.thresholds ?? {};
  const isArticleThresh = thresholds.is_article ?? 0.5;
  // Streamed pages can contain the entire navigation before the headline.
  // Require a single structured article plus substantive paragraphs to rescue them.
  const rescue =
    isArticleProb < isArticleThresh &&
    meta.jsonldArticles.length === 1 &&
    meta.jsonldArticles[0].authors.length &&
    blocks.some(
      (b) => b.tag === "h1" && b.text === meta.jsonldArticles[0].headline,
    ) &&
    blocks.filter(
      (b) =>
        b.tag === "p" &&
        b.wordCount >= 25 &&
        !b.context.inNav &&
        !b.context.chromeClassFlags.size,
    ).length >= 6;
  const brief = shortNews(blocks, meta, pctx.bestHeadingIdx);
  const singleReply = blocks.some(b=>b.tag==='table'&&b.element.ancestors().some(a=>a.attrs.id==='topic-replies'));
  const structured = isArticleProb < isArticleThresh || singleReply ? structuredBody(blocks, meta, pctx.bestHeadingIdx) : null;
  let isArticle =
    Boolean(structured) || brief >= 0 || Boolean(recovered) || isArticleProb >= isArticleThresh ||
    Boolean(rescue) ||
    (blocks.some((b) => b.tag === "h1") &&
      blocks.filter(
        (v, i) => v.tag === "p" && v.wordCount >= 20 && base[i] > 0.8,
      ).length >= 10);

  const zh = bundle.zh === undefined ? zhModel() : bundle.zh;
  const chinese = Boolean(zh && isChinesePage(blocks, base));
  const chineseContent = chinese || Boolean(zh && blocks.some(b=>!b.isHidden && /[一-龥]{2,}/u.test(b.text)) &&
    !/[ぁ-ヿ]/u.test(meta.pageTitle || ''));
  const checkBody = chineseContent && !/^video(?:\.|$)/i.test(meta.ogType || '');
  function rejected() {
    const negConf = round4(1 - isArticleProb);
    const out = {
      isArticle: false,
      isArticleConfidence: negConf,
      title: null,
      titleConfidence: negConf,
      authors: [],
      authorConfidences: [],
      bylineConfidence: negConf,
      authorPresence: null,
      publishedAt: null,
      publishedAtRaw: null,
      publishedAtConfidence: negConf,
      bodyText: null,
      bodyConfidence: checkBody ? 0 : negConf,
      bodyBlockIds: [],
      references: [],
      inlineLinks: [],
    };
    if (options?.trace) {
      out.trace = {
        blocks: blocks.map((b, i) => ({
          id: b.blockId,
          tag: b.tag,
          text: b.text,
          bodyScore: round4(blockProbs[i] ?? 0),
          fields: [],
        })),
        fieldBlocks: { title: [], author: [], date: [], body: [] },
      };
    }
    return out;
  }
  if (!isArticle && !checkBody && options?.allowNonArticle !== true) return rejected();

  // Body blocks. Chinese pages use the Chinese body model when it is loaded.
  // Other fields keep the original body scores and threshold.
  const blockThresh = thresholds.body_block ?? 0.5;
  let bodyCut = blockThresh;
  if (chinese) {
    // Any failure in the Chinese model keeps the original selection.
    try {
      const probs = zh.run(zhRows(blocks, body, meta, pctx), blocks.length);
      if (probs.length === blocks.length && probs.every(Number.isFinite)) {
        blockProbs = probs;
        span = new Float32Array(blocks.length).fill(0.5);
        bodyCut = zh.cut;
      }
    } catch {}
  }
  let chosen = recovered?.published
    ? blocks.flatMap((b, i) => i && !b.isHidden && !b.context.inNav && !b.context.chromeClassFlags.has('related') &&
        !/^(?:版权声明|特别声明|选择字号|相关新闻|一周新闻排行|编辑部推荐)/.test(b.text) &&
        (b.tag === 'p' || /^(?:相关论文信息|图片来源)/.test(b.text) || blockProbs[i] >= bodyCut) ? [i] : [])
    : chooseBlocks(blocks, blockProbs, bodyCut, span);
  if (structured) chosen = structured;
  else if (!chosen.length || chosen.every(i => i === pctx.bestHeadingIdx)) {
    chosen = structuredBody(blocks, meta, pctx.bestHeadingIdx) ?? chosen;
  }
  if (brief >= 0 && !chosen.includes(brief)) chosen.push(brief);
  const discussion = chineseContent && FORUM_URL.test(pctx.url || '');
  const replies = chineseContent ? threadBody(blocks) : [];
  if (replies.length) {
    const prior=chosen.filter(i=>!(/^(?:全站搜[尋索]|搜[索尋]|回复|举报|登录)$/.test(blocks[i].text.trim())&&
      blocks[i].element.ancestors().some(a=>a.classes().some(c=>/(?:search|menu|toolbar|actions)/i.test(c)))));
    chosen = [...new Set([...prior,...replies])].sort((a,b)=>a-b);
  }
  const protectedLayout = structured || recovered || brief>=0 || discussion || replies.length ||
    blocks.some(b=>b.element.classes().includes('reply_content') || b.element.attrs.id==='topic-replies');
  if (chineseContent && !protectedLayout) {
    if (chinese && zh.context) chosen = restoreGaps(blocks,chosen,base,zh);
    chosen = protectBody(blocks,chosen,blockProbs);
  }
  const forced = !chosen.length;
  if (forced && blockProbs.length > 0) {
    let bestB = 0;
    for (let i = 1; i < blockProbs.length; i += 1) {
      if (blockProbs[i] > blockProbs[bestB]) bestB = i;
    }
    chosen.push(bestB);
  }
  if (chineseContent && !protectedLayout && looksLikeIndex(blocks,chosen,pctx,meta,forced)) chosen=[];
  let view=blocks,finalBody=false;
  if (checkBody && !structured && !recovered && brief<0) {
    if (replies.length) isArticle=true;
    else if (!protectedLayout || discussion || !isArticle) {
      const result=recoverBody(initial,chosen,blockProbs,zh.rescue,isArticle,discussion);
      chosen=result.ids;
      finalBody=!!result.final;
      isArticle=isArticle||result.confirmed;
      if (result.overrides) view=blocks.map((b,i)=>result.overrides.get(i)??b);
    }
  }
  if (checkBody && chosen.some(i=>view[i].tag==='pre')) {
    chosen=chosen.filter(i=>{
      const b=view[i];
      if (b.tag==='pre' || !/^(?:运行|清空|重置|复制|复制代码|重载|reload|clear|fork|run|copy|content_copy)(?:\s+(?:运行|清空|重置|复制|重载|reload|clear|fork|run|copy))*$/i.test(b.text.trim())) return true;
      return ![b.element,...b.element.ancestors()].some(n=>n.attrs.role==='toolbar'||n.classes().includes('toolbar')||n.tag==='button');
    });
  }
  const linkBase=pctx.url || (checkBody ? meta.canonicalUrl : null);
  let selection=selectReferences(view,chosen,linkBase);
  if (checkBody && !protectedLayout && !finalBody && zh.readable) {
    const refined=refineBody(initial,selection.indices,blockProbs,zh,isArticle);
    isArticle=refined.article;
    if (refined.ids.length!==selection.indices.length || refined.ids.some((v,i)=>v!==selection.indices[i])) {
      selection=selectReferences(view,refined.ids,linkBase);
    }
  }
  if (!isArticle && options?.allowNonArticle !== true) return rejected();
  const { indices: keptIndices, references, inlineLinks } = selection;
  const bodyBlockIds = keptIndices.map((i) => blocks[i].blockId);
  const bodyParts = [];
  let bodyProbSum = 0;
  for (const i of keptIndices) {
    if (view[i].text) bodyParts.push(bodyTextOf(view[i]));
    bodyProbSum += blockProbs[i];
  }
  let bodyText = bodyParts.join("\n\n").trim() || null;
  const article = meta.jsonldArticles.find(
    (t) =>
      t.isArticleType &&
      t.inHead &&
      t.headline &&
      (t.headline === meta.ogTitle ||
        t.headline === meta.pageTitleStripped ||
        (t.url && t.url === meta.canonicalUrl) ||
        meta.pageTitleStripped?.startsWith(t.headline.slice(0, 40)) ||
        t.headline === blocks[pctx.bestHeadingIdx]?.text),
  );
  if (
    article?.structuredBody?.length > 1000 &&
    (bodyText?.length || 0) < article.structuredBody.length * 0.2
  ) {
    bodyText = article.structuredBody;
    bodyBlockIds.length = 0;
    keptIndices.length = 0;
    references.length = 0;
    inlineLinks.length = 0;
  }
  if (checkBody && !bodyText) isArticle=false;
  const bodyConf =
    keptIndices.length > 0 ? bodyProbSum / keptIndices.length : 0;

  // Title
  const ti = extractTitleCandidates(root, blocks, meta, url, pctx);
  const titleProbs = runRanker(
    bundle,
    "title",
    "title",
    ti.features,
    ti.textTokens,
    ti.candidates.length,
  );
  let predTitleBlockIdx = pctx.bestHeadingIdx;
  let title = null;
  let titleConf = titleProbs[ti.candidates.length] ?? 0;
  if (ti.candidates.length > 0) {
    let bestT = 0;
    for (let i = 1; i < ti.candidates.length; i += 1) {
      if (titleProbs[i] > titleProbs[bestT]) bestT = i;
    }
    const chosenTitle = ti.candidates[bestT];
    title = chosenTitle.text;
    titleConf = titleProbs[bestT];
    if (chosenTitle.blockIdx !== null) predTitleBlockIdx = chosenTitle.blockIdx;
  }

  const best = blocks[pctx.bestHeadingIdx];
  if (chinese && best?.tag === "h1" && title !== best.text && best.text.length >= 5 &&
      meta.pageTitle?.startsWith(best.text) && (title === meta.ogSiteName ||
        (title && meta.pageTitle.endsWith(title) && !best.text.includes(title)))) {
    title = best.text;
    predTitleBlockIdx = pctx.bestHeadingIdx;
    titleConf = 0;
  }
  if (
    meta.ogTitle?.length >= 25 &&
    title?.includes(meta.ogTitle) &&
    meta.ogTitle.length > title.length * 0.48
  )
    title = meta.ogTitle;
  if (recovered) {
    if (title !== recovered.title) titleConf = 0;
    title = recovered.title;
    predTitleBlockIdx = blocks.findIndex(b => b.text === title);
  }
  // Date
  const di = extractDateCandidates(root, blocks, meta, null, url, pctx);
  const dateProbs = runDateHybrid(
    bundle,
    di.features,
    di.contextTokens,
    di.candidates.length,
  );
  const dateMissingThresh = thresholds.date_missing ?? 0.5;
  const hasDateGbdt = (bundle.manifest.gbdt_groups ?? []).includes("date");
  let publishedAt = null;
  let publishedAtRaw = null;
  let dateConf = dateProbs[di.candidates.length] ?? 0;
  let predDateBlockIndices = [];

  if (di.candidates.length > 0) {
    let bestD = 0;
    for (let i = 1; i < di.candidates.length; i += 1) {
      if (dateProbs[i] > dateProbs[bestD]) bestD = i;
    }
    // A modification timestamp can look more prominent than the published date.
    const has = (i, j) => di.features[i * 52 + j];
    if ((has(bestD, 5) || has(bestD, 9)) && !has(bestD, 6) && !has(bestD, 7)) {
      const pub = di.candidates.findIndex(
        (c, i) =>
          has(i, 6) &&
          (has(i, 7) || has(i, 8)) &&
          c.iso < di.candidates[bestD].iso,
      );
      if (pub >= 0) bestD = pub;
    }
    // Prefer an explicit publication timestamp to an adjacent local day.
    const stamp = meta.metaDates.find(
      (d) =>
        /^(article:published_time|dc.date|datepublished)$/i.test(d.sourceKey) &&
        !d.isModifiedOnly &&
        /^\d{4}-\d{2}-\d{2}/.test(d.rawValue),
    );
    const published =
      stamp?.rawValue ||
      (article?.headline === title ? article.datePublished : null);
    const pubIndex = published
      ? di.candidates.findIndex((c) => c.iso === published.slice(0, 10))
      : -1;
    if (
      pubIndex >= 0 &&
      ((stamp?.sourceKey === "article:published_time" &&
        meta.jsonldArticles.some((t) => t.datePublished === stamp.rawValue)) ||
        (!stamp &&
          article.dateModified?.startsWith(di.candidates[bestD].iso)) ||
        Math.abs(
          Date.parse(di.candidates[bestD].iso) -
            Date.parse(di.candidates[pubIndex].iso),
        ) <= 86400000 ||
        has(bestD, 5) ||
        has(bestD, 9))
    )
      bestD = pubIndex;
    const missProb = dateProbs[di.candidates.length];
    const missing = hasDateGbdt
      ? missProb >= dateMissingThresh
      : missProb >= dateMissingThresh || missProb > dateProbs[bestD];
    if (
      missing &&
      (pubIndex < 0 || (stamp && !stamp.sourceKey.includes("published")))
    ) {
      publishedAt = null;
      publishedAtRaw = null;
      dateConf = missProb;
    } else {
      if (missing && pubIndex >= 0) bestD = pubIndex;
      const chosenDate = di.candidates[bestD];
      publishedAt = chosenDate.iso;
      publishedAtRaw = chosenDate.rawExamples[0] ?? chosenDate.iso;
      dateConf = dateProbs[bestD];
      predDateBlockIndices = chosenDate.blockIndices;
    }
  }

  // Older static articles sometimes put creation and modification on a single line.
  if (!publishedAt) {
    const m = blocks
      .at(-1)
      ?.text.match(/\bCreated\s+(\d\d)-(\d\d)-(\d{4}).*Last Modified/i);
    if (
      m &&
      Date.parse(m[3] + "-" + m[1] + "-" + m[2]) > 0 &&
      new Date(m[3] + "-" + m[1] + "-" + m[2]).getUTCDate() === +m[2]
    ) {
      publishedAt = m[3] + "-" + m[1] + "-" + m[2];
      publishedAtRaw = m[0];
      dateConf = 0;
    }
  }
  if (recovered?.published) {
    publishedAt = recovered.published;
    publishedAtRaw = recovered.raw;
    dateConf = 0;
    predDateBlockIndices = [];
  }
  // Authors (Stage 2)
  const ai = extractAuthorCandidates(root, blocks, meta, null, null, url, pctx);
  const authorUsesStage1 = Boolean(bundle.manifest.author_uses_stage1);
  const s2Features = authorUsesStage1
    ? attachStage1AuthorFeatures(
        ai.features,
        ai.candidates,
        base,
        title,
        predTitleBlockIdx,
        predDateBlockIndices,
        blockThresh,
      )
    : ai.features;
  const candBlockIndices = ai.candidates.map((c) => c.blockIndices);
  const { scores: authorProbs, present } = runAuthorHybrid(
    bundle,
    s2Features,
    ai.nameTokens,
    ai.contextTokens,
    candBlockIndices,
    ai.candidates.length,
  );
  const authorThresh = thresholds.author ?? 0.5;
  const authors = [];
  const authorConfidences = [];

  // An absence prediction raises the bar for weak names. A strong
  // explicit credit can still win when page-level evidence is sparse.
  const threshold = present < 0.2 ? 0.7 : authorThresh;
  const authorBlockIdxSet = new Set();
  const checkCredit = chinese || (chineseContent && (discussion || /[一-龥]{2}/u.test(title || '')));
  const credible = name => !checkCredit || !weakCredit(name,meta,blocks);
  for (let i = 0; i < ai.candidates.length; i++) {
    if (authorProbs[i] >= threshold && credible(ai.candidates[i].name)) {
      authors.push(ai.candidates[i].name);
      authorConfidences.push(round4(authorProbs[i]));
      for (const biIdx of ai.candidates[i].blockIndices || []) {
        authorBlockIdxSet.add(biIdx);
      }
    }
  }
  if (recovered?.authors?.length) {
    authors.splice(0, authors.length, ...recovered.authors);
    authorConfidences.splice(0, authorConfidences.length, ...authors.map(() => 0));
    authorBlockIdxSet.clear();
  }
  const profile = !authors.length && (chinese || structured) && blogCredit(blocks, meta, pctx.bestHeadingIdx);
  if ((checkCredit || profile) && !recovered?.authors?.length) {
    const heading = predTitleBlockIdx != null && predTitleBlockIdx >= 0 ? predTitleBlockIdx : pctx.bestHeadingIdx;
    const credit = chineseCredit(blocks, meta, heading, article);
    const { names: found, index, explicit } = credit.names.length || !profile ? credit : profile;
    const names = explicit ? found : found.filter(credible);
    const expand = explicit && authors.every(a => names.includes(a) || /^Article Information$/i.test(a));
    if (names.length && (!authors.length || (expand && names.some(n => !authors.includes(n))))) {
      const scores = names.map(name => authorConfidences[authors.indexOf(name)] ?? 0);
      authors.splice(0, authors.length, ...names);
      authorConfidences.splice(0, authorConfidences.length, ...scores);
      authorBlockIdxSet.clear();
      if (index >= 0) authorBlockIdxSet.add(index);
    }
  }
  const bylineConfidence = round4(authors.length ? present : 1 - present);
  const out = {
    isArticle,
    isArticleConfidence: round4(isArticle ? isArticleProb : 1 - isArticleProb),
    title,
    titleConfidence: round4(titleConf),
    authors,
    authorConfidences,
    bylineConfidence,
    authorPresence: round4(present),
    publishedAt,
    publishedAtRaw,
    publishedAtConfidence: round4(dateConf),
    bodyText,
    bodyConfidence: round4(bodyConf),
    bodyBlockIds,
    references,
    inlineLinks,
  };
  if (zh?.credit && !authors.length && bodyText && !recovered &&
      (chinese || (/\p{Script=Han}.*\p{Script=Han}/u.test(title || '') && !/[ぁ-ヿ]/u.test(title) &&
        (bodyText.match(/\p{Script=Han}/gu)?.length ?? 0) >= 40))) {
    const candidate = rankCredit(zh.credit, creditCandidates(initial, out));
    if (candidate && candidate.list.every(credible)) {
      authors.push(...candidate.list);
      authorConfidences.push(...candidate.list.map(() => round4(candidate.confidence)));
      out.bylineConfidence = out.authorPresence = round4(candidate.confidence);
      for (const i of candidate.indices) authorBlockIdxSet.add(i);
    }
  }
  if (options?.rich) {
    const rendered = renderRich(view, keptIndices, bodyText, linkBase || url || null);
    out.html = rendered.html;
    out.markdown = rendered.markdown;
    out.images = rendered.images;
    out.codeBlocks = rendered.codeBlocks;
    out.wordCount = rendered.wordCount;
  }
  if (options?.trace) {
    const bodyIdxSet = new Set(keptIndices);
    const dateIdxSet = new Set(predDateBlockIndices || []);
    const titleIdx =
      predTitleBlockIdx != null && predTitleBlockIdx >= 0 && predTitleBlockIdx < blocks.length
        ? predTitleBlockIdx
        : null;
    const fieldBlocks = { title: [], author: [], date: [], body: [] };
    const traced = blocks.map((b, i) => {
      const fields = [];
      if (titleIdx === i) {
        fields.push("title");
        fieldBlocks.title.push(b.blockId);
      }
      if (authorBlockIdxSet.has(i)) {
        fields.push("author");
        fieldBlocks.author.push(b.blockId);
      }
      if (dateIdxSet.has(i)) {
        fields.push("date");
        fieldBlocks.date.push(b.blockId);
      }
      if (bodyIdxSet.has(i)) {
        fields.push("body");
        fieldBlocks.body.push(b.blockId);
      }
      return {
        id: b.blockId,
        tag: b.tag,
        text: view[i].text,
        bodyScore: round4(blockProbs[i] ?? 0),
        fields,
      };
    });
    out.trace = { blocks: traced, fieldBlocks };
  }
  return out;
}
