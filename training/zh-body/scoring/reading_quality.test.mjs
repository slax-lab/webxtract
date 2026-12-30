import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHtml,extractBlocks} from '../../../packages/dom-extractor/src/zh/html-tree.js';
import {reference,gradeReading} from './reading_quality.mjs';

function sample(html,keep,unknown=0,url='https://example.org/post'){
  const root=parseHtml(html),blocks=extractBlocks(root);
  const meta={pageTitle:root.find('title')?.spacedText(),ogType:root.findAll('meta').find(n=>n.attrs.property==='og:type')?.attrs.content};
  const accepted=Object.fromEntries(blocks.map((b,i)=>[i,+keep(b)]));
  const ref=reference({blocks,root,meta},url,{reference:{accepted,unknown},metadata:{title:meta.pageTitle,authors:null}});
  return {ref,blocks,grade:(text,fields={})=>gradeReading(ref,blocks,{text,...fields})};
}

test('video description stays independent of channel biography, series titles, controls and article thresholds',()=>{
  const {ref,grade}=sample(`<head><meta property="og:type" content="video.other"></head><body>
    <h1>示范视频</h1><div class="video-desc-container"><div class="basic-desc-info">示范视频</div></div>
    <a class="up-name">主讲人</a><div class="up-description">作者简介</div><div class="copyright-text">版权声明</div>
    <div class="video-pod__list multip"><div class="title-txt">第一集</div><div class="duration">02:30</div></div>
    <div class="video-pod__list"><div class="title-txt">推荐视频</div></div></body>`,()=>true);
  assert.equal(ref.kind,'video');assert.equal(ref.ids.length,1);assert.equal(ref.episodes.length,1);
  const q=grade('示范视频',{authors:['主讲人'],episodes:['第一集']});
  assert.equal(q.descriptionExact,1);assert.equal(q.episodeRecall,1);assert.equal(q.author,1);assert.equal(q.f2,undefined);
  assert.equal(grade('作者简介').descriptionRecall,0);
});

test('a video without an evidenced description is not graded as an empty article',()=>{
  const {ref,grade}=sample('<meta property="og:type" content="video.other"><h1>新闻</h1><span>123次播放</span>',()=>false);
  assert.equal(ref.status,'unavailable');assert.equal(grade('').descriptionRecall,null);assert.equal(grade('').empty,undefined);
});

test('an exact duplicate headline or a short editorial line is minor, while the raw match still includes it',()=>{
  const {grade}=sample('<title>短文标题</title><article><p>这是很短的正文。</p></article>',b=>b.tag==='p');
  const result=grade('短文标题\n\n这是很短的正文。\n编辑：小张');
  assert.equal(result.legacy,0);assert.equal(result.matched,0);assert.equal(result.pass,1);
  assert.equal(result.tier,'minor');assert.equal(result.titleRepeat,1);assert.equal(result.edgeCredit,1);
  assert.equal(grade('短文标题').pass,0);assert.equal(grade('').tier,'empty');
  assert.equal(grade('短文标题\n这是很短的正文。\n更多推荐文章请扫描二维码关注').tier,'severe');
});

test('code punctuation and repeated prose get independent checks even with strong text overlap',()=>{
  const text='应用程序执行这个命令时应当先进行检查。'.repeat(8);
  const {ref,grade}=sample(`<article><p>${text}</p><pre>if (a !== b) return;</pre></article>`,()=>true);
  assert.equal(ref.kind,'document');const result=grade(text+'\nif (a === b) return;');
  assert.equal(result.precision,1);assert.equal(result.codeLoss,1);assert.equal(result.pass,0);
  assert.equal(grade(text+'\n'+text+'\nif (a !== b) return;').duplicate,1);
});

test('index and disputed samples have separate denominators and a thread can retain replies',()=>{
  const html='<article><p>提问</p><p>回复</p></article>';
  const neg=sample(html,()=>false).grade('更多');assert.equal(neg.falseArticle,1);assert.equal(neg.pass,undefined);
  const pending=sample(html,()=>true,1).grade('正文');assert.equal(pending.f2,undefined);
  const discussion=sample(html,()=>true,0,'https://example.org/t/topic/123');assert.equal(discussion.ref.kind,'discussion');
  assert.equal(discussion.grade('提问\n回复').pass,1);
});
