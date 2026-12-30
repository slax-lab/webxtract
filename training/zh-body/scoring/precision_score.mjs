import {gradeReading} from './reading_quality.mjs';
import {normalize} from './metrics.mjs';
import {bodyTextOf} from '../../../packages/dom-extractor/src/zh/selection.js';
import {anchors,resolve} from '../../../packages/dom-extractor/src/zh/references.js';

const label=/^(?:参考文献|参考资料|论文链接|原文链接|論文連結|原文連結|相关论文信息|文献链接|论文地址|原文地址|参考链接|原始论文|论文原文|论文网址|论文全文|论文全文链接|来源链接|项目主页链接|DOI)\s*[:：]/i;
const exact=s=>(s||'').normalize('NFKC').replace(/\s+/gu,' ').trim();
const urls=t=>[...t.matchAll(/https?:\/\/[^\s<>"'，。；！？、【】「」《》]+/giu)].map(m=>m[0].replace(/[.,;]+$/,''));
const clean=u=>u?.replace(/\/$/,'');
const junk=/^(?:回复|评论|举报|收藏|分享|全站搜[尋索]|加载中[.…]*|点击下载|下载|附件列表|编号\s*标题\s*发布时间|[012](?:\.\d+)?x|版权声明[:：].*|免责声明[:：].*|凡本报注明.*)$/iu;

export function ordered(blocks,ids,text){
  const norm=normalize(text),seen=new Set();let prev=-1,found=0,inversions=0;
  const expected=ids.map(i=>normalize(blocks[i].text)).join('\n');
  for(const i of ids){
    const t=normalize(blocks[i].text);
    if(t.length<12||seen.has(t)||expected.indexOf(t)!==expected.lastIndexOf(t))continue;
    seen.add(t);
    const at=norm.indexOf(t);
    if(at<0||norm.indexOf(t,at+1)>=0)continue;
    if(at<prev)inversions++;
    prev=at;found++;
  }
  return {inversions,ordered:found>=2?1-inversions/(found-1):null};
}

export function quality(ref,blocks,out,url){
  const text=out.bodyText||'',rendered=exact(text);
  const canonical=blocks.map(b=>b.element&&b.tag==='table'?{...b,text:bodyTextOf(b)}:b);
  const score=gradeReading(ref,canonical,{text,title:out.title,date:out.publishedAt,authors:out.authors});
  if(ref.status!=='positive')return score;
  const wanted=new Set(),retained=new Set([...out.references,...out.inlineLinks].map(l=>clean(l.url)));
  for(const link of urls(text))retained.add(clean(resolve(link,url)));
  const critical=new Set(ref.critical||[]);
  for(const i of ref.ids){
    const b=canonical[i];
    if(label.test(b.text.trim())){
      const hrefs=b.links??[...anchors(b)].map(a=>a.attrs.href);
      for(const raw of [...hrefs,...urls(b.text)]){
        const href=resolve(raw,url);if(href)wanted.add(clean(href));
      }
    }
  }
  const missingLinks=[...wanted].filter(u=>!retained.has(u));
  const lost=[...critical].filter(i=>{
    const b=canonical[i];
    if(!b||!b.text.trim()||!ref.ids.includes(i))throw Error('Invalid critical block');
    if(label.test(b.text)&&wanted.size&&missingLinks.length===0&&urls(b.text).length)return false;
    return !rendered.includes(exact(b.text));
  });
  const {inversions,ordered:order}=ordered(canonical,ref.ids,text);
  const fake=!!text&&(score.recall===0||text.trim().split(/\n+/).every(s=>junk.test(s.trim()))&&retained.size===0);
  const serious=!!(score.severe||inversions||lost.length||missingLinks.length||fake);
  const pass=!!score.pass&&!serious;
  return {...score,critical:critical.size,criticalLost:lost.length,requiredLinks:wanted.size,missingLinks:missingLinks.length,
    inversions,order,fake:+fake,pass:+pass,severe:+serious,tier:score.empty?'empty':serious?'severe':pass?score.tier:'review'};
}
