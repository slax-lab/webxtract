import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHtml,extractBlocks} from '../../../packages/dom-extractor/src/zh/html-tree.js';
import {bodyTextOf} from '../../../packages/dom-extractor/src/zh/selection.js';
import {quality} from './precision_score.mjs';

const url='https://example.org/post';
const score=(blocks,critical,text,links=[])=>quality({status:'positive',kind:'article',metadata:{},ids:blocks.map((_,i)=>i),structure:[],code:[],critical},blocks,{bodyText:text,authors:[],inlineLinks:[],references:links},url);

test('a missing or inverted conclusion fails even with high overlap',()=>{
  const paragraphs=Array.from({length:10},(_,i)=>`第${i+1}次测量时，工作人员记录仪表的读数和时间，并将结果保存到单独的记录表格中。`);
  paragraphs.push('最终结论：该方案不合格。');
  const b=paragraphs.map(text=>({text,tag:'p'}));
  const reference=paragraphs.join('\n');
  assert.equal(score(b,[10],reference).pass,1);
  for(const t of [paragraphs.slice(0,-1).join('\n'),reference.replace('不合格','合格')]){
    const check=score(b,[10],t);assert(check.f2>.95);assert.equal(check.severe,1);assert.equal(check.pass,0);
  }
  const reversed=score(b,[10],paragraphs.reverse().join('\n'));
  assert(reversed.inversions>0);assert.equal(reversed.pass,0);
});

test('a repeated URL embedded in the final source does not move the first paragraph',()=>{
  const source='https://example.org/long/path/guide';
  const middle='第一段的原始内容足以唯一标记它在正文中的位置。';
  const b=[source,middle,'参考 '+source].map(text=>({tag:'p',text}));
  assert.equal(score(b,[],middle+'\n参考 '+source).inversions,0);
});

test('a citation needs the real target, not only its anchor text',()=>{
  const text='论文链接：实验报告',blocks=[{text,tag:'p',links:['/paper']}];
  assert.equal(score(blocks,[],text).pass,0);
  assert.equal(score(blocks,[],text,[{url:'https://example.org/ad'}]).missingLinks,1);
  assert.equal(score(blocks,[],text,[{url:'https://example.org/paper'}]).pass,1);
});

test('the same cells in compact form pass; changes to key cells fail',()=>{
  const blocks=extractBlocks(parseHtml('<table><tr><th>项目</th><th>城市</th><th>价格</th></tr><tr><td>检测</td><td>广州</td><td>120</td></tr><tr><td>检查</td><td>上海</td><td>360</td></tr></table>'));
  const t=bodyTextOf(blocks[0]);assert.equal(score(blocks,[0],t).pass,1);
  assert.equal(score(blocks,[0],t.replace('120','210')).pass,0);
});

test('nonempty controls and a passable article are counted separately',()=>{
  const b=[{tag:'p',text:'这是有明确结论的一篇短文。'}];
  assert.equal(score(b,[],'评论').fake,1);
  assert.equal(quality({status:'negative'},b,{bodyText:'评论'},url).falseArticle,1);
  assert.equal(quality({status:'uncertain'},b,{bodyText:'评论'},url).pass,undefined);
});
