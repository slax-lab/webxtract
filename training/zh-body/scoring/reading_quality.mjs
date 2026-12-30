import {fieldMetrics,measure} from './reading_metrics.mjs';
import {normalize} from './metrics.mjs';

export const qualityPolicy = {
  precision: .95, recall: .90, severeRecall: .5, severeNoise: .2, legacyPrecision: .98,
};

const hasClass = (node,name) => node.classes().includes(name);
const present = b => !b.isHidden && !b.context.isSrOnly && b.text.trim();
const exact = s => (s||'').normalize('NFKC').replace(/\s+/gu,' ').trim();
const countHits = (texts,test) => texts.filter(test).length;

function videoReference(prep,metadata){
  const visible=prep.blocks.filter(present);
  const titles=visible.filter(b=>b.tag==='h1');
  const descriptions=visible.filter(b=>{
    const node=b.element;
    return (hasClass(node,'basic-desc-info') && node.ancestors().some(a=>hasClass(a,'video-desc-container'))) ||
      (node.classes().some(c=>/^summary(?:__|$)/.test(c)) && !b.context.inAside && !b.context.inNav &&
        !b.context.chromeClassFlags.has('related'));
  });
  const creators=prep.root.findAll('a').filter(a=>!a.context.isHidden && hasClass(a,'up-name')).map(a=>a.spacedText().trim()).filter(Boolean);
  const episodes=visible.filter(b=>hasClass(b.element,'title-txt') && b.element.ancestors().some(a=>hasClass(a,'video-pod__list') && hasClass(a,'multip')));
  const chapters=visible.filter(b=>b.element.ancestors().some(a=>a.classes().some(c=>/^video-chapters?$/.test(c))));
  const description=descriptions.length===1 ? descriptions[0] : null;
  const authors=creators.length===1 ? creators : metadata.authors;
  return {kind:'video',status:description?'described':'unavailable',ids:description?[description.blockId]:[],
    metadata:{...metadata,title:titles.length===1?titles[0].text:metadata.title,authors},
    episodes:episodes.map(b=>b.blockId),chapters:chapters.map(b=>b.blockId)};
}

function kindOf(prep,url,body){
  const u=new URL(url),path=u.pathname;
  if (/^\/(?:t\/(?:[^/]+\/)?\d+|discuss\/\d+|thread-\d+|topics?\/\d+|questions?\/\d+|q\/\d+)(?:$|[./-])/.test(path) ||
      prep.blocks.some(b=>b.element.attrs.id==='topic-replies'||hasClass(b.element,'crawler-post')))return 'discussion';
  if (/^(?:music\.song|audio|podcast)/i.test(prep.meta.ogType||'') ||
      prep.root.findAll('meta').some(a=>a.attrs.property==='og:audio') ||
      (prep.root.find('audio')&&/(?:播客|节目|podcast|episode|#\d+)/i.test(prep.meta.pageTitle)))return 'podcast';
  if (body.some(b=>b.tag==='pre') || /^docs\./i.test(u.hostname) ||
      /\/(?:docs|manual|guide|reference|learn|tutorial)\//i.test(path) || /技术文档|教程|开发文档|中文文档/.test(prep.meta.pageTitle))return 'document';
  if (prep.meta.ogType==='image' || (prep.root.findAll('img').length>=3 &&
      (countHits(body,b=>b.tag==='figcaption')>=3 || /图集|圖集|组图|组照|写真集|摄影作品|圖片集/.test(prep.meta.pageTitle))))return 'gallery';
  return 'article';
}

export function reference(prep,url,verdict){
  const {accepted,unknown}=verdict.reference;
  const metadata=verdict.metadata;
  if (/^video(?:\.|$)/i.test(prep.meta.ogType||''))return videoReference(prep,metadata);
  const body=prep.blocks.filter(b=>accepted[b.blockId]===1);
  const ids=body.map(b=>b.blockId);
  if(unknown)return {kind:'uncertain',status:'uncertain',ids,metadata};
  if(!body.some(b=>normalize(b.text)))return {kind:'index',status:'negative',ids:[],metadata};
  const kind=kindOf(prep,url,body);
  const code=body.filter(b=>b.tag==='pre').map(b=>b.blockId);
  const structure=body.filter(b=>/^h[2-6]$/.test(b.tag)||['li','figcaption','table','blockquote','dt','dd'].includes(b.tag) ||
    kind==='podcast' && /\d{1,2}:\d{2}/.test(b.text)).map(b=>b.blockId);
  return {kind,status:'positive',ids,metadata,code,structure};
}

function retained(blocks,ids,text){
  if(!ids?.length)return null;
  let hits=0;
  const available=new Map();
  for(const i of ids){
    const target=exact(blocks[i].text);
    if(!target)continue;
    if(!available.has(target))available.set(target,text.split(target).length-1);
    const left=available.get(target);
    if(left>0){hits++;available.set(target,left-1)}
  }
  return hits/ids.length;
}

function duplicatePassage(blocks,ids,text){
  const seen=new Map();
  for(const i of ids){
    if(blocks[i].tag==='pre')continue;
    const paragraph=exact(blocks[i].text);
    if(paragraph.length>=80)seen.set(paragraph,(seen.get(paragraph)||0)+1);
  }
  const paragraphs=text.split(/\n+/).map(exact);
  for(const p of paragraphs){
    if(!seen.has(p))continue;
    const remaining=seen.get(p);
    if(!remaining)return true;
    seen.set(p,remaining-1);
  }
  return false;
}

const creditLine=/^(?:责任编辑|校对|审核|责编|編輯|编辑|撰稿|通讯员|记者|作者|来源|摄影|供图)\s*[:：|｜]\s*[^。！？\n]{1,36}$/u;

function minorExtras(ref,blocks,text){
  const lines=text.split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const first=exact(lines[0]),title=exact(ref.metadata.title);
  const titleRepeat=!!title && first===title && first!==exact(blocks[ref.ids[0]].text);
  if(titleRepeat)lines.shift();
  const expected=new Set(ref.ids.map(i=>exact(blocks[i].text)));
  const marginal=s=>creditLine.test(s)&&!expected.has(exact(s));
  let credits=0;
  if(lines.length && marginal(lines[0])){lines.shift();credits++}
  if(lines.length && marginal(lines.at(-1))){lines.pop();credits++}
  return {titleRepeat,credits,remaining:lines.join('\n')};
}

export function gradeReading(ref,blocks,output){
  const text=(output.text||'').trim(),result={chars:text.length};
  if(ref.status==='uncertain')return result;
  if(ref.status==='negative')return {...result,falseArticle:+!!text};
  const meta=fieldMetrics(ref.metadata,output);
  const truth=ref.ids.map(i=>blocks[i].text).join('\n');
  if(ref.kind==='video'){
    const description=ref.status==='described'?measure(truth,text):null;
    return {...result,...meta,descriptionRecall:description?.recall??null,descriptionPrecision:description?.precision??null,
      descriptionExact:description?+(exact(text)===exact(truth)):null,
      episodeRecall:retained(blocks,ref.episodes,exact((output.episodes||[]).join('\n'))),
      chapterRecall:retained(blocks,ref.chapters,exact((output.chapters||[]).join('\n')))};
  }
  const body=measure(truth,text),raw=exact(text);
  const {titleRepeat,credits,remaining}=minorExtras(ref,blocks,text);
  const minor=titleRepeat||credits>0;
  const core=minor?measure(truth,remaining):body;
  const codeRecall=retained(blocks,ref.code,raw),structureRecall=retained(blocks,ref.structure,raw);
  const repeated=duplicatePassage(blocks,ref.ids,text);
  const empty=!text,low=body.recall<qualityPolicy.severeRecall;
  const severe=empty||low||repeated||(codeRecall!==null&&codeRecall<1)||core.precision<1-qualityPolicy.severeNoise;
  const matched=body.precision>=qualityPolicy.precision && body.recall>=qualityPolicy.recall;
  const pass=!severe && core.precision>=qualityPolicy.precision && core.recall>=qualityPolicy.recall;
  const tier=empty?'empty':severe?'severe':!pass?'review':minor?'minor':'clean';
  return {...result,...meta,...body,empty:+empty,low:+low,duplicate:+repeated,titleRepeat:+titleRepeat,edgeCredit:+!!credits,
    codeRecall,structureRecall,codeLoss:codeRecall==null?null:+(codeRecall<1),severe:+severe,tier,
    legacy:+(body.precision>=qualityPolicy.legacyPrecision && body.recall>=qualityPolicy.recall),
    matched:+matched,pass:+pass};
}
