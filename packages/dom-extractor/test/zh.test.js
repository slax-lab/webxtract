import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extract, extractMany, ExtractError } from "../dist/zh/index.js";
import { chooseBlocks } from "../src/zh/selection.js";
import { isChinesePage, ZH_ROW } from "../src/zh/zh.js";
import { parseZh } from "../src/zh/compact-core.js";
import { restoreGaps, protectBody } from '../src/zh/zh-context.js';
import { extractBlocks, parseHtml } from '../src/zh/html-tree.js';

test('Chinese body preserves a low-scoring section between prose anchors and a final example', () => {
  const html=`<article><p>作者：小林</p><p>第一段是原文，说明今天测试的内容以及组件之间的数据关系。</p>
    <aside class="callout"><h3>注意</h3><p>保持状态。</p></aside>
    <p>返回之前：</p><pre>return a + b;</pre><blockquote>有一段很重要的引文。</blockquote>
    <ul><li>准备</li><li>调试</li></ul><table><tr><td>一</td><td>二</td></tr></table>
    <div class="promo"><p>扫码领取优惠</p></div><p hidden>隐藏信息</p><nav><p>导航项目</p></nav>
    <ul><li>邮箱订阅：每日资讯</li><li>公众号：每日资讯</li></ul>
    <ul><li><a href="#install">本节安装</a></li><li><a href="/news">站外导读</a></li></ul>
    <p>第二段是原文，接下来将演示如何保存修改并在下一次发起请求。</p>
    <ol><li>初始化</li><li>最后一步</li></ol><footer><p>版权信息</p></footer></article>`;
  const blocks=extractBlocks(parseHtml(html));
  const anchors=blocks.flatMap((b,i)=>/第一段|第二段|初始化/.test(b.text)?[i]:[]);
  const scores=blocks.map((b,i)=>anchors.includes(i) ? .9 : .01);
  const ids=protectBody(blocks,anchors,scores);
  const text=ids.map(i=>blocks[i].text).join('\n');
  for(const part of ['注意','保持状态','返回之前','return a + b','引文','准备','调试','一','二','最后一步'])assert.ok(text.includes(part),part);
  assert.match(text,/本节安装/);
  assert.doesNotMatch(text,/扫码|隐藏信息|导航项目|版权|作者|每日资讯|站外导读/);
  assert.deepEqual(ids,[...new Set(ids)].sort((a,b)=>a-b));
});

test('the last scored paragraph is not the end of a tutorial or CMS story',()=>{
  const blocks=extractBlocks(parseHtml(`<article><h1>排序</h1><p>第一步是准备输入数组，确保每一项都是整数。</p>
    <p>接下来把它们按照数字大小进行排列，并比较这两种结果。</p>
    <h2>练习</h2><p>试一试：</p><ol><li>定义数组</li><li>反转它</li></ol><pre>items.reverse();</pre>
    <div class="related"><p>其他教程介绍了对象的类型。</p></div><footer>结束信息</footer></article>`));
  const text=protectBody(blocks,[1,2],blocks.map(()=>.01)).map(i=>blocks[i].text).join('\n');
  assert.match(text,/练习[\s\S]*反转它[\s\S]*items.reverse/);
  assert.doesNotMatch(text,/其他教程|结束信息/);
  const news=extractBlocks(parseHtml('<form><div class="article-content"><p>经过一周的精心准备，今天上午画展终于在市中心开幕。</p><p>展览将持续三个月。</p><p>责任编辑：王明</p></div></form>'));
  assert.deepEqual(protectBody(news,[0],[.8,.02,.03]),[0,1]);
});

test('a pure category list has no body, but a short poem does',async()=>{
  const h='<title>分类：新闻</title><h1>新闻</h1><ul>'+Array.from({length:15},(_,i)=>`<li><a href="/${i}">今天发布的第${i}条最新科技新闻和产品信息</a> 2026-11-22</li>`).join('')+'</ul>';
  const r=await extract(h,{url:'https://example.org/category/abc',allowNonArticle:true});
  assert.equal(r.bodyText,null);assert.deepEqual(r.bodyBlockIds,[]);assert.deepEqual(r.inlineLinks,[]);
  const poem=await extract('<title>小溪</title><article><h1>小溪</h1><p>溪水绕过长桥。</p></article>',{allowNonArticle:true});
  assert.match(poem.bodyText,/溪水/);
  const guide=h.replace('<ul>','<p>根据使用场景选择安装方式，下一章将详细介绍完整配置。</p><ul>');
  assert.ok((await extract(guide,{url:'https://example.org/category/howto',allowNonArticle:true})).bodyText);
});

test('a Chinese short story can be recovered before the default page rejection',async()=>{
  const text='为了核实保护区内的鸟类种群数据，研究人员今年春天开展了一次实地调查。';
  const h=`<title>自然保护区年报 - 山林日报</title><h3>自然保护区年报</h3><div class="v_news_content"><p>${text}</p></div>`;
  const r=await extract(h);
  assert.equal(r.bodyText,text);assert.equal(r.isArticle,true);
  const bare=await extract('<p>溪水绕过长桥。</p>');assert.equal(bare.bodyText,null);
});

test('a post with a video keeps the text and destination instead of the copyright notice',async()=>{
  const intro='这部纪录片获得了评委推荐。它记录了一户家庭在冬天的生活。';
  const h=`<title>冬天的故事</title><article><h1>冬天的故事</h1><div class="prose"><p>${intro}</p><p><a href="/watch/15">视频地址</a></p></div>
    <p class="post-notice">本文内容来自网络，版权归原作者所有。转载请注明出处：https://example.org/</p></article>`;
  for(const allowNonArticle of [false,true]){
    const r=await extract(h,{url:'https://example.org/post/1',allowNonArticle});
    assert.match(r.bodyText,/纪录片[\s\S]*视频地址/);assert.doesNotMatch(r.bodyText,/版权归/);
    assert.deepEqual(r.inlineLinks.map(l=>l.url),['https://example.org/watch/15']);
  }
});

test('a single file in an article wins over a comment reply and hidden, promoted or unrelated downloads',async()=>{
  const h=`<title>培训资料下载</title><main><h1>培训资料下载</h1><div class="entry-content">
    <div class="wp-block-file"><a href="/training.pdf">课程资料</a><a href="/training.pdf">下载</a></div>
    <div class="promo"><a href="/ad.pdf">广告下载</a></div><div hidden><a href="/hidden.doc">隐藏资料</a></div></div>
    <div class="wp-block-comment-reply-link"><a href="#comment">回复</a></div>
    <div class="related"><a href="/other.pdf">更多文档</a></div></main>`;
  const r=await extract(h,{url:'https://example.org/news'});
  assert.equal(r.bodyText,'课程资料 下载');assert.deepEqual(r.inlineLinks.map(l=>l.url),['https://example.org/training.pdf']);
  assert.ok(r.inlineLinks.every(l=>r.bodyBlockIds.includes(l.blockId)));
});

test('a titled file list can be the complete public notice, without its column labels',async()=>{
  const h=`<title>今日招标结果</title><p class="detailTitle">今日招标结果</p><div class="fileBox"><div>附件列表</div>
    <div>编号 标题 发布时间</div><ul><li><div>1 <a href="./a.doc">今日招标结果.doc</a> 2026.01.02</div></li></ul></div>`;
  const r=await extract(h,{url:'https://example.org/bids/2026/'});
  assert.match(r.bodyText,/今日招标结果\.doc/);assert.doesNotMatch(r.bodyText,/编号|附件列表/);
  assert.deepEqual(r.inlineLinks.map(l=>l.url),['https://example.org/bids/2026/a.doc']);
});

test('a short post keeps the first and last sentences in document order',async()=>{
  const lines=['再说说这次出行：','先沿着湖边往北走，再走一段山路，到了山顶就可以看到小镇了。','这是最好的季节。'];
  const h=`<title>秋游记录</title><article><h1>秋游记录</h1><div class="post-body">${lines.map(t=>`<p>${t}</p>`).join('')}</div></article>`;
  assert.equal((await extract(h)).bodyText,lines.join('\n\n'));
});

test('only controls, column names or copyright text do not constitute a successful body',async()=>{
  for(const html of ['<div class="comments"><a href="/reply">回复</a></div>',
    '<p class="copyright">本文内容来自网络，版权归原作者所有。转载请注明出处：https://example.org</p>',
    '<div>编号 标题 发布时间</div>', '<div>附件列表</div><div><a href="javascript:void(0)">下载</a></div>']){
    for(const allowNonArticle of [true,false]){
      const r=await extract(html,{allowNonArticle});
      assert.equal(r.bodyText,null);assert.equal(r.bodyConfidence,0);assert.deepEqual(r.bodyBlockIds,[]);assert.deepEqual(r.inlineLinks,[]);
    }
  }
});

test('short lists of people have group headings, unlike a stack of news cards',async()=>{
  const group=(heading,people)=>`<section><h4>${heading}</h4><ul>${people.map(name=>`<li><a href="/${name}"><p>${name}</p></a></li>`).join('')}</ul></section>`;
  const h=`<title>示范学院</title><div class="banner"><p>学院位于北方，是一所以自然科学为主的综合院校。</p></div>
    <main><h3>专家名录</h3>${group('教授',['李平','陈安','许峰'])}${group('副教授',['王林','陈奇','林敏'])}</main>`;
  const r=await extract(h,{url:'https://example.org/team/'});
  assert.match(r.bodyText,/教授[\s\S]*李平[\s\S]*副教授[\s\S]*林敏/);assert.doesNotMatch(r.bodyText,/学院位于/);
  assert.equal(r.inlineLinks.length,6);
});

test('a news list, an ad, or a hidden attachment cannot rescue a rejected page',async()=>{
  const html='<title>活动通知</title><h1>活动通知</h1><div class="related"><a href="/old.pdf">活动通知.pdf</a></div><article><div class="entry-content"><a hidden href="/secret.pdf">查看附件</a><div class="promo"><a href="/ad.pdf">下载</a></div></div></article>';
  const r=await extract(html,{url:'https://example.org/news/'});
  assert.equal(r.bodyText,null);assert.deepEqual(r.inlineLinks,[]);
});

test('a paywall prompt and a counters line alone do not rescue the article',async()=>{
  const html='<title>本期观点 - 示例站</title><article><h2>本期观点</h2><div>小明 阅读(389) 评论(0)</div><div class="postcontent">您没有浏览权限，只有成为会员才能浏览，点此加入此项目！</div></article>';
  for(const allowNonArticle of [false,true])assert.equal((await extract(html,{allowNonArticle})).bodyText,null);
});

test('a genuine paragraph about copyright, a code sample and a forum reply are not UI controls',async()=>{
  const text='我们讨论的是版权归属问题。作者授权的作品应该怎样标注出处？';
  const html=`<title>版权制度讨论</title><article><h1>版权制度讨论</h1><p>${text}</p><pre>回复</pre></article>`;
  const r=await extract(html,{allowNonArticle:true});assert.match(r.bodyText,/版权归属问题/);
  const thread=`<title>讨论记录</title><h1>讨论记录</h1><div id="discuss-post"><p>${text}</p><p>谢谢。</p></div>`;
  assert.match((await extract(thread,{url:'https://example.org/discuss/123'})).bodyText,/版权归属问题/);
});

test('an attachment list stays anchored to its section and retains the original URL',async()=>{
  const h=`<title>招标结果公告</title><h1>招标结果公告</h1><section><p>附件列表</p><p><a href="result.pdf?x=1">结果文件</a></p></section>
    <section class="related"><p><a href="/more.xlsx">其他项目附件</a></p></section>`;
  const r=await extract(h,{url:'https://example.org/notice/a.html'});
  assert.deepEqual(r.inlineLinks.map(x=>x.url),['https://example.org/notice/result.pdf?x=1']);
  assert.doesNotMatch(r.bodyText,/其他项目附件/);
});

test('a curated selection of cards remains readable when an introduction is also present',async()=>{
  const intro='这里列出本月所有活动的安排，方便读者逐项查看。';
  const cards=Array.from({length:8},(_,i)=>`<article><h2><a href="/event${i}">第${i}场音乐会</a></h2><p>第${i}场音乐会的参与者将在市民中心集合，然后乘车前往露天广场，演出将持续一小时。</p></article>`).join('');
  const r=await extract(`<title>本月活动</title><h1>本月活动</h1><p>${intro}</p>${cards}`,{allowNonArticle:true});
  assert.match(r.bodyText,/第0场音乐会[\s\S]*第7场音乐会/);
});

test('only the message cell of a forum layout table is used when a disclaimer outranks it',async()=>{
  const msg='请问这本书的序言为什么和第一版不同？';
  const h=`<title>版本差异</title><h1>版本差异</h1><div id="postlist"><table id="pid42"><tr><td>个人资料</td><td><div class="authi">读者 发表于 2026-01-01</div><table><tr><td id="postmessage_42">${msg}<a href="/book">原书</a></td></tr></table></td></tr><tr><td>回复</td><td>举报</td></tr></table></div><div class="footer-note"><p>免责声明：本站所有信息仅供交流学习。</p></div>`;
  const r=await extract(h,{url:'https://example.org/thread-42-1-1.html'});
  assert.match(r.bodyText,/版本不同|第一版不同/);assert.doesNotMatch(r.bodyText,/个人资料|举报|免责声明/);
  assert.deepEqual(r.inlineLinks.map(l=>l.url),['https://example.org/book']);
});

test('photography details within the main article take priority over the author card',async()=>{
  const h=`<title>海边照片</title><article><h1>海边照片</h1><div class="entry-content"><p>相机：胶片机</p><p>焦距：50mm</p>
    <div class="author-card"><h4 class="author-name"><a href="/person">作者账号</a></h4></div></div></article>
    <div class="related"><article><h3>其他照片</h3></article></div>`;
  const r=await extract(h,{url:'https://example.org/archives/123'});
  assert.match(r.bodyText,/相机：胶片机[\s\S]*焦距：50mm/);assert.doesNotMatch(r.bodyText,/作者账号|其他照片/);
});

test('a linked chapter heading and its lead are sufficient document evidence',async()=>{
  const lead='本章介绍日期操作。示例参见';
  const html=`<title>日期 — 语言文档</title><meta name="description" content="本章介绍日期操作。示例参见日历模块。"><main><section><h1>日期<a href="#date">¶</a></h1><p>${lead}<a href="/calendar">日历模块</a>。</p></section></main>`;
  const r=await extract(html,{url:'https://example.org/guide/date'});
  assert.match(r.bodyText,/本章介绍日期操作/);
});

test('a hidden quiz result does not replace the visible introduction',async()=>{
  const html='<title>知识测验</title><h1>知识测验</h1><div class="article-body"><section class="quiz-header"><p>通过这些互动问题测试基础知识</p></section><div class="quiz-hidden quiz-result"><h2>测验完成！</h2></div></div>';
  const out=await extract(html,{allowNonArticle:true});
  assert.match(out.bodyText,/互动问题/);assert.doesNotMatch(out.bodyText,/测验完成/);
});

test('a corroborated lead and an authored list survive a low page score',async()=>{
  const lead='请先根据提交类型选择对应的服务方式，具体办理要求如下：';
  const h=`<head><title>办理须知 - 信息中心</title><meta property="og:type" content="article"><meta name="description" content="${lead}申请方式：邮寄。审核时间：三日。"></head>
    <body><div class="sidebar-layout"><h1>办理须知</h1><div class="panel-body"><p>${lead}</p><ul><li>申请方式：邮寄。</li><li>审核时间：三日。</li></ul></div></div></body>`;
  const r=await extract(h);
  assert.match(r.bodyText,/具体办理要求如下[\s\S]*申请方式[\s\S]*审核时间/);
});

test('short unlinked headings and descriptions inside the same detail area are distinct from a link directory',async()=>{
  const name='白玉环',detail='此器环形，表面光滑，整体呈乳白色。器物的两端分别刻有细密的纹饰，边缘带有磨损痕迹。';
  const html=`<head><title>${name}_展馆藏品</title></head><body><div><div class="item-title">${name}</div><div><p>${detail}</p></div></div></body>`;
  assert.equal((await extract(html)).bodyText,detail);
});

test('an ordered book outline needs several numbered chapters with nested entries',async()=>{
  const rows=['一','二','三'].map((s,i)=>`<li>第${s}章. 内容<ol><li><a href="${i}.html">${i+1}.1. 引言</a></li></ol></li>`).join('');
  const html=`<title>数据手册</title><main><div class="book"><p>本书共分为三个部分，供同学们参考。</p></div><ol>${rows}</ol></main>`;
  const r=await extract(html,{url:'https://example.org/docs/book'});
  assert.match(r.bodyText,/第一章[\s\S]*第二章[\s\S]*第三章[\s\S]*3\.1/);
  assert.equal(r.inlineLinks.length,3);
});

test('a file endpoint needs local evidence, a usable URL and a readable label',async()=>{
  const url='https://example.org/budget/2026';
  const notice=files=>`<title>经费预算公示</title><h1>经费预算公示</h1><section><h2>附件列表</h2><div>编号 标题 发布时间</div>${files}</section>`;
  const h=notice(`<p><a href="/get?id=23">支出明细</a></p><p><a href="/get?id=23">下载</a></p>
    <p><a download="预算表.xlsx" href="/get?id=24">下载</a></p><p><a href="/docs/25">填报指南.pdf</a></p>
    <h3>往期通知</h3><p><a href="/old.pdf">去年附件</a></p>`);
  for(const allowNonArticle of [false,true]){
    const r=await extract(h,{url,allowNonArticle});
    assert.equal(r.isArticle,true);
    assert.equal(r.bodyText,'支出明细\n\n预算表.xlsx\n\n填报指南.pdf');
    assert.deepEqual(r.inlineLinks.map(l=>[l.text,l.url]),[['支出明细','https://example.org/get?id=23'],['预算表.xlsx','https://example.org/get?id=24'],['填报指南.pdf','https://example.org/docs/25']]);
    for(const link of r.inlineLinks)assert.ok(r.bodyBlockIds.includes(link.blockId));
    for(const href of ['#','/budget/2026#files','javascript:void(0)','https://user@example.org/item.pdf','']){
      const empty=await extract(notice(`<p><a download href="${href}">附件文件.pdf</a></p><p>回复</p>`),{url,allowNonArticle});
      assert.equal(empty.bodyText,null,href);assert.equal(empty.isArticle,false);assert.deepEqual(empty.inlineLinks,[]);
    }
  }
});

test('login buttons, missing files and another section cannot stand in for the attachment',async()=>{
  const url='https://example.org/a';
  const page=html=>`<title>今年预算报告</title><body><main><h1>今年预算报告</h1><div class="entry-content">${html}</div></main></body>`;
  for(const body of ['<h2>附件清单</h2><p><a href="/login">登录后下载</a></p>',
    '<h2>附件列表</h2><p>暂无附件</p>', '<p><a href="javascript:void(0)">资料下载.doc</a></p>',
    '<h2>附件清单</h2><p><a href="/login">请先登录查看资料</a></p>']){
    for(const allowNonArticle of [false,true]){
      const r=await extract(page(body),{url,allowNonArticle});
      assert.equal(r.bodyText,null,body);assert.deepEqual(r.inlineLinks,[]);assert.equal(r.isArticle,false);
    }
  }
  const result=await extract(page('<h2>附件列表</h2><a href="/download?id=1">本次公示.pdf</a><h2>往期通知</h2><p><a href="/old.pdf">旧公示</a></p>'),{url});
  assert.equal(result.bodyText,'本次公示.pdf');assert.deepEqual(result.inlineLinks.map(l=>l.url),['https://example.org/download?id=1']);
});

test('an attachment table keeps only usable entries, and a heading alone is empty',async()=>{
  const url='https://example.org/a/';
  const h=body=>`<title>征集申报通知</title><h1>征集申报通知</h1><section><p>附件清单</p><table>
    <tr><th>编号</th><th>标题</th><th>发布时间</th></tr>${body}</table></section>`;
  const row=link=>`<tr><td>1</td><td>${link}</td><td>2026-04-25</td></tr>`;
  const bad=row('<a rel="sponsored" href="/ad.pdf">广告.pdf</a>')+row('<a hidden href="/hidden.pdf">隐藏.pdf</a>')+row('<a href="#">文档下载</a>');
  for(const content of ['',bad])assert.equal((await extract(h(content),{url,allowNonArticle:true})).bodyText,null);
  const r=await extract(h(bad+row('<a href="/download?id=1">项目申报书.docx</a>')),{url});
  assert.equal(r.bodyText,'项目申报书.docx');assert.deepEqual(r.inlineLinks.map(l=>l.url),['https://example.org/download?id=1']);
});

test('authored series keep their headings, descriptions and links within the list',async()=>{
  const title='消失的老手艺',intro='为了记录这些老手艺的变化，编辑走访了多地的匠人。这里记录了他们的亲身经历。';
  const cards=['竹编','织布','制伞','印染'].map((s,i)=>`<li><a href="/story/${i}"><div><h5>${s}｜${title}</h5><p>第${i}位老师傅向我们讲述了这些年的变化与他第一次入行的故事。</p></div></a></li>`).join('');
  const h=`<title>${title}｜年终特刊</title><meta name="description" content="${intro}"><p>${intro}</p><ul>${cards}</ul>
    <div class="related"><h5><a href="/ad">往期推荐</a></h5></div>`;
  const r=await extract(h,{url:'https://example.org/feature/1'});
  assert.match(r.bodyText,/走访[\s\S]*竹编[\s\S]*织布[\s\S]*制伞[\s\S]*印染[\s\S]*第3位/);
  assert.doesNotMatch(r.bodyText,/往期推荐/);assert.equal(r.inlineLinks.length,4);
  const list=`<title>${title} - 标签</title><ul>${cards.replace(/<p>.*?<\/p>/g,'')}</ul>`;
  assert.equal((await extract(list,{url:'https://example.org/tags/craft'})).bodyText,null);
});

test('a grouped documentation landing needs a matching lead and chapter summaries',async()=>{
  const intro='本章讲解如何将资料导入到本地并配置离线同步，适合初次使用的读者。';
  const chapters=['准备工作','开始同步'].map((name,i)=>`<section><h2>${name}</h2>${['环境','设置','检查'].map(s=>`<div><h3><a href="${i}/${s}">${name}：${s}</a></h3><p>本节介绍${name}的${s}以及具体的操作步骤。</p></div>`).join('')}</section>`).join('');
  const h=`<title>离线文档手册</title><meta property="og:type" content="article"><meta name="description" content="${intro}"><main><h1>离线文档手册</h1><p>${intro}</p>${chapters}<section class="related"><h2>相关文章</h2><h3><a href="/other">另一本书</a></h3></section></main>`;
  const r=await extract(h,{url:'https://example.org/docs/offline'});
  assert.match(r.bodyText,/本章讲解[\s\S]*准备工作：环境[\s\S]*开始同步：检查/);assert.equal(r.inlineLinks.length,6);
  assert.doesNotMatch(r.bodyText,/另一本书/);
});

test('a single low-scoring heading does not break an already retained chapter link run',async()=>{
  const {inspectBody}=await import('../src/zh/zh-rescue.js');
  const {restoreStructure}=await import('../src/zh/zh-structure.js');
  const root=parseHtml(`<title>工具接入手册</title><main><h1>工具接入手册</h1><p>下面列出已经接入文档系统的几个工具，分别介绍各自的安装方法。</p><ul>${['安装工具','导入文档','生成目录','检查链接'].map((s,i)=>`<li><div><h3><a href="/guide/${i}">${s}</a></h3></div></li>`).join('')}</ul><aside class="related"><ul><li><h3><a href="/ad">另一篇文章</a></h3></li></ul></aside></main>`);
  const blocks=extractBlocks(root),keep=new Set([1,3,4,6]);
  const {rows}=inspectBody(root,blocks,{}, {blockInCard:[]},[...keep]);
  restoreStructure(rows,keep,'https://example.org/docs/');
  const text=[...keep].sort((a,b)=>a-b).map(i=>blocks[i].text).join('\n');
  assert.match(text,/安装工具[\s\S]*导入文档[\s\S]*生成目录[\s\S]*检查链接/);
  assert.equal(rows.filter(r=>r.excluded).length,1);
  assert(!text.includes('另一篇文章'));
});

test('a document tree stays paired with the section introducing it',async()=>{
  const list=['创建会话','刷新状态','释放资源','查看结果'].map((s,i)=>`<li><a href="./${i}.html">${s}</a></li>`).join('');
  const h=`<title>会话管理手册</title><section><h1>会话管理手册</h1><p>本节介绍如何建立和使用会话，以便在刷新时保留必要的用户设置。</p><h2>目录</h2><ul class="chunklist">${list}</ul></section>
    <aside><ul class="chunklist">${list.replace('创建会话','工具索引')}</ul></aside>`;
  const r=await extract(h,{url:'https://example.org/book/'});
  assert.match(r.bodyText,/本节介绍[\s\S]*目录[\s\S]*创建会话[\s\S]*查看结果/);assert.doesNotMatch(r.bodyText,/工具索引/);
  assert.equal(r.inlineLinks.length,4);
});

test('preserve inline tutorial notes and examples through pruning, excluding sidebar widgets',async()=>{
  const h=`<html lang="zh-CN"><title>数组排序教程</title><article><h1>数组排序教程</h1>
    <p>我们先准备好示例数据，然后逐个比较数组里面的整数，最后将排序结果保存下来。</p>
    <aside class="alert alert-success"><p>注意：这里需要保留原始数组。</p><pre>const copy = items.slice();</pre></aside>
    <aside class="sidebar note"><p>订阅本周热门</p><pre>sidebar()</pre></aside><aside role="note" hidden><pre>hidden()</pre></aside>
    <aside class="ai-note"><p class="ai-note-text">这段自动摘要概括了本页所有文字，不应代替作者原文。</p></aside>
    <aside class="alert note-tip"><p>这一提示也属于教程的一部分，需要与正文一起阅读。</p></aside>
    <p>接下来将这些数字按从小到大的顺序排列，最后核对两个数组的长度是否一致。</p>
    <div class="playground"><div class="toolbar">运行 清空</div><pre>copy.sort((a,b) =&gt; a-b);</pre></div>
    <div class="comments"><pre>comment()</pre></div></article></html>`;
  const r=await extract(h,{url:'https://example.org/guide/'});
  assert.match(r.bodyText,/准备好[\s\S]*注意[\s\S]*items.slice[\s\S]*接下来[\s\S]*copy.sort/);
  assert.match(r.bodyText,/这一提示也属于教程的一部分/);
  assert.doesNotMatch(r.bodyText,/订阅|sidebar\(|hidden\(|comment\(|清空|自动摘要|不应代替/);
});

test('repeated steps in different examples survive, while a second rendering is collapsed',async()=>{
  const steps='<pre>project config show --verbose --all</pre><p>现在检查这些项目的<a href="/options">所有设置</a>是否正确，然后重新运行下一条命令来查看结果。</p><pre>project build --target local --verbose --output results</pre><pre>project run --target local --verbose --show-details --print-summary</pre>';
  const body=['本地项目','远程项目'].map((s,i)=>`<h2>${s}</h2><p>在配置${s}之前，先根据下面的步骤检查运行环境，避免已有的设置产生影响。</p><pre>project init ${i}</pre>${steps}`).join('')+'<h2>运行结束</h2><p>如果上述两个项目的构建都已完成，接下来就可以逐项比较执行结果了。</p>';
  const h=`<title>项目运行指南</title><article><h1>项目运行指南</h1><div class="desktop">${body}</div><div class="mobile">${body}</div></article>`;
  const r=await extract(h,{url:'https://example.org/guide/2'});
  assert.equal(r.bodyText.match(/project config show/g)?.length,2);assert.equal(r.bodyText.match(/运行结束/g)?.length,1);
});

test('single-entry blogs retain numbered subsections with annotated reading lists',()=>{
  const blocks=extractBlocks(parseHtml(`<div class="entry single vcard author"><p>作者：陈辰</p>
    <p>下面是我今年整理的一份关于科学研究和实验方法的阅读记录，按所属学科分类。</p>
    <p>1. 物理</p><p>下面几篇是我在实验中经常参考的资料。</p>
    <ul><li><a href="/one">记录波长和观测值的实验步骤</a></li><li><a href="/two">如何标定仪器</a></li></ul>
    <p>2. 材料</p><p>具体的测量方法见下一节。</p><div class="related"><p>相关文章</p><p>热门广告</p></div></div>`));
  const ids=protectBody(blocks,[],blocks.map((_,i)=>i===1 ? .8 : .01));
  assert.deepEqual(ids.map(i=>blocks[i].text),blocks.slice(1,8).map(b=>b.text));
});

test('neighboring data tables and their introduction stay together',async()=>{
  const table=n=>`<table><tr><th>序号</th><th>名称</th><th>说明</th></tr><tr><td>${n}</td><td><a href="/i/${n}">第${n}项登记</a></td><td>已提交</td></tr></table>`;
  const h=`<title>本月登记公告</title><main><h1>本月登记公告</h1><div><p>各地本月新登记项目统计如下：</p><p>本月登记的项目已经完成公示，所有申报材料均可在对应项目页面查阅。</p></div>${table(1)}${table(2)}${table(3)}<div class="related">${table(4)}</div></main>`;
  const r=await extract(h,{url:'https://example.org/notice/1'});
  assert.match(r.bodyText,/统计如下[\s\S]*第1项登记[\s\S]*第3项登记/);assert.doesNotMatch(r.bodyText,/第4项登记/);
});

test('Chinese evidence keeps a final sourced sentence and its actual paper URL',async()=>{
  const h=`<html lang="zh-CN"><head><title>科研成果公示</title></head><body><article><h1>科研成果公示</h1><div class="article-content">
    <p>这个团队在过去十年中持续收集了不同地区的观测数据，并公布了完整的实验方法。</p>
    <p>研究结果表明，来自各地区的数据都出现了相似的季节性变化。</p>
    <p>展览持续至六月底。（李宁）</p><p>论文链接：<a href="/paper/1">研究数据</a></p>
    <div class="related"><p>论文链接：<a href="/ad">其他机构的研究</a></p></div></div></article></body></html>`;
  const r=await extract(h,{url:'https://example.org/story'});
  assert.match(r.bodyText,/展览持续至六月底[\s\S]*研究数据/);
  assert.deepEqual(r.references.map(x=>x.url),['https://example.org/paper/1']);
  assert.ok(r.references.every(x=>r.bodyBlockIds.includes(x.blockId)));
});

test('site-wide optional widget flags never mark the article itself as a recommendation',async()=>{
  const article='<article><h1>出发前的准备工作</h1><div class="entry-content"><p>出发之前需要先检查装备是否完好，然后记得带上准备好的纸质地图。</p><p>再次确认路线和出发的时间，同行的人也要知道集合地点。</p></div></article>';
  for(const flags of ['hide_related','related-posts-enabled','no-recommendations']){
    const r=await extract(`<title>出发前的准备工作</title><body class="single-post ${flags}">${article}</body>`,{url:'https://example.org/guide/3'});
    assert.match(r.bodyText,/纸质地图[\s\S]*集合地点/);
  }
});

test('a nested layout table needs its own title, publication line and prose cell',async()=>{
  const headline='青少年天文摄影展在科技馆开展';
  const h=`<html><head><title>${headline} - 校园新闻</title></head><body><table><tr><td>首页 栏目 导航</td></tr></table>
    <table><tr><td><table><tr><td>${headline}</td></tr><tr><td>来源：校报记者 发稿时间：2026-06-01 10:29</td></tr>
    <tr><td><p>科技馆今天面向公众开放，展示了各学校学生在野外拍摄的一百多幅天文照片。</p><p>这次展览将持续到六月底。</p>
    <p>原文链接：<a href="./more">活动安排</a></p></td></tr></table></td><td><table><tr><td><a href="/promo">推荐新闻</a></td></tr></table></td></tr></table>
    <table><tr><td>版权所有</td></tr></table></body></html>`;
  const r=await extract(h,{url:'https://example.org/details/1'});
  assert.equal(r.title,headline);assert.match(r.bodyText,/科技馆今天[\s\S]*持续到六月底/);assert.doesNotMatch(r.bodyText,/推荐新闻|导航|版权所有/);
  assert.ok([...r.references,...r.inlineLinks].some(l=>l.url==='https://example.org/details/more'));
});

test('a video tag is not a source list; a preface can point to the original article',async()=>{
  const text='今天的影片主要讲述怎样挑选资料，再根据实验数据逐步核实相关结论。';
  const video=await extract(`<title>实验方法</title><meta property="og:type" content="video.other"><article><p>${text}</p></article><div class="tag-panel"><div><a href="/tag1">论文</a></div><div><a href="/tag2">期刊</a></div></div>`,{url:'https://example.org/videos/1',allowNonArticle:true});
  assert.equal(video.references.length,0);
  const story=await extract(`<title>实验方法</title><article><h1>实验方法</h1><div class="post-content"><blockquote><p>原文链接：<a href="/paper">原始论文</a></p></blockquote><p>${text}</p><p>逐条检查以后，研究人员接受了数据中反映的这个趋势。</p></div></article>`,{url:'https://example.org/articles/1',allowNonArticle:true});
  assert.deepEqual(story.references.map(l=>l.url),['https://example.org/paper']);
});

test('a single table reply and nested forum discussion are substantive, unlike ordinary news comments',async()=>{
  const h=`<title>文章存储方案</title><body><h1>文章存储方案</h1><div class="topic_content"><p>大家平时是怎么保存资料的？</p></div>
    <div id="topic-replies"><div id="r_21"><table><tr><td><div class="reply_content">建议在本地也存一份。</div></td></tr></table></div></div></body>`;
  assert.match((await extract(h,{url:'https://example.org/t/343'})).bodyText,/保存资料[\s\S]*本地也存/);
  const thread=`<title>如何备份项目</title><h1>如何备份项目</h1><div class="article-content"><div class="markdown-body"><p>如何保留所有的历史记录？</p></div></div>
    <div class="threaded comments"><div class="comments-feed"><div class="comment"><div class="comment-body markdown-reply"><p>第一步是导出数据。</p><pre>backup --all</pre></div>
    <div id="reply39"><div class="reply-comments-content">谢谢！</div></div><div class="reactions">举报</div></div></div></div>`;
  const r=await extract(thread,{url:'https://example.org/qa/t/12'});
  assert.match(r.bodyText,/历史记录[\s\S]*导出数据[\s\S]*backup --all[\s\S]*谢谢/);assert.doesNotMatch(r.bodyText,/举报/);
});

test('an authored syllabus replaces a playback control; a bare list of links does not',async()=>{
  const groups=['上册','下册','补充篇'].map((t,j)=>`<section><div>第${j+1}章 ${t}</div><div><a href="/l/${j}">朗读练习</a> <a href="/q/${j}">课后问题</a></div></section>`).join('');
  const r=await extract(`<title>读写课本</title><body><div class="speed-options">2.0x</div><h1>读写课本</h1><div>${groups}</div></body>`,{url:'https://example.org/lesson/4'});
  assert.match(r.bodyText,/第1章[\s\S]*第3章/);assert.doesNotMatch(r.bodyText,/2.0x/);assert.equal(r.inlineLinks.length,6);
});

test('a lone paragraph without final punctuation survives a following comments heading',async()=>{
  const story='天空慢慢放晴，气温也比昨天低了不少。早晨走在路上已经可以感受到秋天的凉意，非常舒服';
  const r=await extract(`<title>初秋随记</title><meta property="og:type" content="article"><body><main><article><header><h1>初秋随记</h1></header><div class="prose"><p>${story}</p></div></article><section><h2>评论</h2></section></main></body>`,{url:'https://example.org/posts/autumn'});
  assert.ok(r.bodyText.includes(story));
});

test('a bare search button, playback speed, or disclaimer cannot be the body',async()=>{
  for(const text of ['全站搜尋','2.0x','免责声明：本作品转载仅供参考，不构成任何投资建议。']){
    const r=await extract(`<title>本周资讯</title><body><h1>本周资讯</h1><div>${text}</div></body>`,{url:'https://example.org/page/1',allowNonArticle:true});
    assert.equal(r.bodyText,null,text);assert.equal(r.isArticle,false);
  }
});

test('separate thread messages override the search control without taking signatures',async()=>{
  const h=`<title>显示效果讨论</title><body><div class="site-search"><h3>全站搜尋</h3></div><h1>显示效果讨论</h1>
    <dl class="thread-list"><dd class="first-thread"><div class="floor">1 樓</div><div class="user-comment-block">请问这次更新在图片显示效果上有什么变化吗？</div></dd>
    <dd><div class="floor">2 樓</div><div class="user-comment-block"><div class="comment">颜色更鲜艳了。</div><div class="signature">个人签名</div></div></dd></dl></body>`;
  const out=await extract(h,{url:'https://example.org/talk/17'});
  assert.match(out.bodyText,/图片显示[\s\S]*颜色更鲜艳/);assert.doesNotMatch(out.bodyText,/全站搜尋|个人签名/);
});

test('thread posts keep short replies and code, excluding the pager',async()=>{
  const line='第一条：大家都在用什么方式管理日常的时间呢？';
  const html=`<h1>如何管理自己的时间</h1><main>${[line,'第二条，平时用纸笔。','谢谢。'].map((s,i)=>`<div class="topic-body" id="post_${i}"><div class="post"><p>${s}</p><pre>work(${i})</pre></div></div>`).join('')}<nav>下一页</nav></main>`;
  const r=await extract(html,{url:'https://example.org/t/planning/42',allowNonArticle:true});
  assert.match(r.bodyText,/第二条[\s\S]*谢谢。[\s\S]*work\(2\)/);
  assert.doesNotMatch(r.bodyText,/下一页/);
});

test('a news dateline overrides a site placeholder and stops before editorial roles',async()=>{
  const head='<title>某地新闻中心最新进展</title><meta name="author" content="null"><article><h1>某地新闻中心最新进展</h1>';
  const story='近日，某地发布了最新的科技成果。实验中研究者使用了两种办法处理数据，最后给出了结果。';
  const options={allowNonArticle:true};
  const r=await extract(head+'<p>本报讯（通讯员 李明 张梅）'+story+'</p><p>责任编辑：小李</p></article>',options);
  assert.deepEqual(r.authors,['李明','张梅']);
  const other=await extract(head+'<p>'+story+'</p><p>采访中的记者表示这不是作者署名。</p></article>',options);
  assert.deepEqual(other.authors,[]);
  const blog=head.replace('content="null"','content="晨光"')+'<p>'+story+'</p></article>';
  const meta='<meta property="og:site_name" content="晨光">';
  const person='<script type="application/ld+json">{"@type":"Article","headline":"某地新闻中心最新进展","author":{"@type":"Person","name":"晨光"}}</script>';
  assert.deepEqual((await extract(meta+person+blog,options)).authors,['晨光']);
  assert.deepEqual((await extract(meta+blog,options)).authors,[]);
});

test('separate article cards cannot anchor an unrelated region',()=>{
  const blocks=extractBlocks(parseHtml('<article><p>一段独立摘要，讲述一个与主题有关的完整新闻故事。</p></article><p>无关内容</p><article><p>另一篇摘要，介绍另一个人的经历和对这件事情的看法。</p></article>'));
  assert.deepEqual(protectBody(blocks,[0,2],[.9,.1,.9]),[0,2]);
});

test('Chinese context only restores confident isolated non-promotional gaps', () => {
  const blocks = Array.from({length: 7}, (_,i)=>({tag:'p',text:`第${i}段正文内容`,isHidden:false,context:{chromeClassFlags:new Set()}}));
  const selected=[0,2,4,6];
  const model={context:{run:(x,n)=>{ assert.equal(x.length,n*142); return [.995,.999,.4]; }},promo:{run:()=>[.01,.95,.01]}};
  assert.deepEqual(restoreGaps(blocks,selected,new Float32Array(7),model),[0,1,2,4,6]);
  assert.deepEqual(restoreGaps(blocks,[0,3,6],new Float32Array(7),model),[0,3,6]);
  assert.deepEqual(restoreGaps(blocks,selected,new Float32Array(7),{}),selected);
  blocks[1].text = 'bash 复制 已复制 复制失败';
  assert.deepEqual(restoreGaps(blocks,[0,2],new Float32Array(7),model),[0,2]);
});

const prose = (text) => ({ text, isHidden: false, tag: "p", context: { inNav: false, inCode: false } });

test("only pages written mainly in Chinese use the Chinese body model", () => {
  const zh = Array.from({ length: 4 }, () => prose("我们把写入方式改成了批处理，每次积累一百条记录后再统一提交，这样就减少了网络往返次数。"));
  const en = Array.from({ length: 4 }, () => prose("We grouped the rows into batches of one hundred before each commit to the database."));
  const ja = Array.from({ length: 4 }, () => prose("私たちは書き込みをまとめて送るようにしました。これで往復の回数が減りました。"));
  const scores = new Float32Array(4).fill(0.9);
  assert.equal(isChinesePage(zh, scores), true);
  assert.equal(isChinesePage(en, scores), false);
  assert.equal(isChinesePage(ja, scores), false);
  // English prose with a few Chinese words in comments or captions stays on the original model.
  assert.equal(isChinesePage([...en, ...en, prose("评论：写得不错")], new Float32Array(9).fill(0.9)), false);
});

test("a Chinese checkpoint built for other features is rejected", () => {
  const bytes = new Uint8Array(14);
  const view = new DataView(bytes.buffer);
  view.setFloat32(0, 0.5, true);
  view.setUint16(4, ZH_ROW - 1, true);
  view.setFloat32(6, 0, true);
  view.setUint16(10, 1, true);
  view.setUint16(12, 49152, true);
  assert.throws(() => parseZh(bytes), /expects/);
  view.setUint16(4, ZH_ROW, true);
  assert.equal(parseZh(bytes).dim, ZH_ROW);
  view.setFloat32(0, NaN, true);
  assert.throws(() => parseZh(bytes), /threshold/);
  view.setFloat32(0, 0.5, true);
  view.setUint16(10, 0, true);
  assert.throws(() => parseZh(bytes), /header/);
  view.setUint16(10, 1, true);
  const split = new Uint8Array(20);
  split.set(bytes);
  const v = new DataView(split.buffer);
  v.setUint16(12, ZH_ROW, true);
  v.setUint16(16, 49152, true);
  v.setUint16(18, 49152, true);
  assert.throws(() => parseZh(split), /split/);
});

test('context forests are versioned and reject truncated or trailing data', () => {
  const bytes = readFileSync(new URL('../weights/zh.bin',import.meta.url));
  const model = parseZh(bytes);
  assert.equal(model.context.dim,142);
  assert.equal(model.promo.dim,142);
  assert.equal(model.rescue.dim,57);
  const forest=dim=>{
    const b=Buffer.alloc(14);
    b.writeFloatLE(.5);b.writeUInt16LE(dim,4);b.writeUInt16LE(1,10);b.writeUInt16LE(49152,12);
    return b;
  };
  const legacy=Buffer.concat([forest(ZH_ROW),Buffer.from([0x43,0x5a,1,0]),forest(142),forest(142)]);
  assert.equal(parseZh(legacy).context.dim,142);
  const v2=Buffer.concat([forest(ZH_ROW),Buffer.from([0x43,0x5a,2,0]),forest(142),forest(142),forest(57)]);
  assert.equal(parseZh(v2).rescue.dim,57);
  const v3=Buffer.concat([forest(ZH_ROW),Buffer.from([0x43,0x5a,3,0]),forest(142),forest(142),forest(57),forest(48),forest(80)]);
  assert.equal(parseZh(v3).readable.dim,48);assert.equal(parseZh(v3).retain.dim,80);
  assert.throws(()=>parseZh(v3.subarray(0,-14)));
  assert.throws(()=>parseZh(bytes.subarray(0,-1)));
  assert.throws(()=>parseZh(Buffer.concat([bytes,Buffer.of(0)])));
});

test("an unreadable Chinese checkpoint falls back to the original model", async () => {
  const { initZh, zhModel } = await import("../src/zh/compact-browser.js");
  const warn = console.warn;
  console.warn = () => {};
  try {
    initZh(new Uint8Array([1, 2, 3]));
    assert.equal(zhModel(), null);
  } finally {
    console.warn = warn;
  }
});

test("a hidden WeChat body container still counts as visible prose", async () => {
  const para = "<p>去年冬天，团队发现数据库写入速度明显变慢。随着用户不断增加，后台任务需要等待很长时间才能完成，尤其是在周末的访问高峰期。</p>";
  const html = `<html><head><title>数据库写入优化</title></head><body><h1>数据库写入优化</h1>
    <div id="js_content" style="visibility: hidden;">${para.repeat(6)}</div></body></html>`;
  const r = await extract(html);
  assert.match(r.bodyText ?? "", /批处理|写入速度明显变慢/);
  const hidden = html.replace("visibility: hidden;", "display: none;");
  assert.doesNotMatch((await extract(hidden)).bodyText ?? "", /写入速度明显变慢/);
});

test('large inline resources do not prevent extracting the article', async () => {
  const story = readFileSync(new URL('../../../examples/article.html', import.meta.url),'utf8');
  const large = story.replace('</head>',`<script>${'a'.repeat(10485760)}</script></head>`);
  assert.ok(large.length>10485760);
  assert.equal((await extract(large)).bodyText,(await extract(story)).bodyText);
});

test("rejects invalid inputs", async () => {
  for (const bad of ["",null,"https://example.com"]) {
    await assert.rejects(() => extract(bad), ExtractError);
  }
});

test("long gap suppresses weak suggestions but permits a second strong region", () => {
  const b = Array.from({ length: 24 }, () => ({
    tag: "p",
    context: { inArticle: true },
    wordCount: 50,
    linkWordCount: 0,
  }));
  const p = new Float32Array(24);
  p[0] = 0.9;
  p[20] = 0.6;
  p[22] = 0.95;
  assert.deepEqual(chooseBlocks(b, p, 0.5), [0, 22]);
});

const title = "Using a queue to distribute work across many machines";
const body = Array.from(
  { length: 10 },
  (_, i) =>
    "<p>In experiment " +
    i +
    " each worker takes a message off the queue and processes it. We can control the number of jobs in flight by adjusting the number of available workers.</p>",
).join("");

for (const name of [null, "Tae Kim"]) {
  test("extracts article " + (name ? "with credit" : "without credit"), async () => {
    const html =
      "<html><head><title>" +
      title +
      "</title>" +
      (name ? '<meta name="author" content="' + name + '">' : "") +
      "</head><body><article><h1>" +
      title +
      "</h1>" +
      (name
        ? '<p class="byline">By <a rel="author">' + name + "</a></p>"
        : "") +
      '<time datetime="2025-04-10">April 10, 2025</time>' +
      body +
      "</article><footer>Post on LinkedIn</footer></body></html>";
    const result = await extract(html, {
      url: "https://example.com/blog/distributing-work",
    });
    assert.equal(result.isArticle, true);
    assert.equal(result.title, title);
    assert.equal(result.publishedAt, "2025-04-10");
    assert.deepEqual(result.authors, name ? [name] : []);
    assert.ok(result.authorPresence >= 0 && result.authorPresence <= 1);
    assert.match(result.bodyText, /experiment 9/);
    assert.doesNotMatch(result.bodyText, /LinkedIn/);
  });
}

for (const separator of ["paragraphs", "breaks"]) {
  test("recovers prose from a one-row layout table with " + separator, async () => {
    const prose = separator === "paragraphs" ? body :
      "<font>September 2026<br><br>" +
      body.replaceAll("</p><p>", "<br> \n <br>").slice(3, -4) + "</font>";
    const html = `<html><head><title>${title}</title></head><body>
      <table><tr><td><a href="/">Home</a></td>
      <td><img alt="${title}">${prose}</td></tr></table></body></html>`;
    const r = await extract(html, { url: "https://example.org/essay.html" });
    assert.equal(r.isArticle, true);
    assert.equal(r.title, title);
    assert.equal(r.bodyBlockIds.length, 10);
    assert.equal(r.bodyText, body.replaceAll("</p><p>", "\n\n").slice(3, -4));
  });
}

test("data and code tables stay together even with long paragraphs", async () => {
  const code = body.replaceAll("</p><p>", "\n\n").slice(3, -4);
  const html = `<head><title>${title}</title></head><body><article><h1>${title}</h1>${body}
    <table><tr><th>Run</th><th>Notes</th></tr>
    <tr><td>42</td><td>${body}</td></tr></table>
    <table><tr><td>1</td><td><pre>${code}</pre></td></tr></table>
    </article></body>`;
  const { init, extract: browserExtract } = await import("../dist/zh/browser.js");
  const weights = readFileSync(new URL("../dist/zh/zh.bin", import.meta.url));
  const tiny = readFileSync(new URL("../dist/zh/tiny.bin", import.meta.url));
  const author = readFileSync(new URL("../dist/zh/zh-author.bin", import.meta.url));
  await init("data:application/octet-stream;base64," + tiny.toString("base64"), "data:application/octet-stream;base64," + weights.toString("base64"), "data:application/octet-stream;base64," + author.toString("base64"));
  const { trace } = await browserExtract(html, { trace: true });
  assert.deepEqual(trace.blocks.map(b => b.tag), ["h1", ...Array(10).fill("p"), "table", "table"]);
});

test('a bylined story inside nested layout tables keeps the story and excludes surrounding widgets', async () => {
  const name = '研究团队公布最新的观测结果';
  const paras = Array.from({length:4}, (_,i) => `第${i}段：为了比较观测结果，研究人员在多个城市进行了连续测量，随后将所有的数值记录在实验报告中。`);
  const html = `<head><title>${name}—新闻—网站</title></head><body><table><tr><td><table>
    <tr><td><div>作者：刘霞 来源：科技日报 发布时间：2026/12/21 12:41:19</div>选择字号：小 中 大</td></tr>
    <tr><td><div><table><tr><td>${name}</td></tr></table>
    <html><body>${paras.map(t=>`<p>${t}</p>`).join('')}</body></html><div>特别声明：不要转载</div></div></td></tr>
    </table></td></tr></table><table><tr><td>相关新闻</td></tr></table></body>`;
  const r = await extract(html);
  assert.equal(r.title,name);
  assert.deepEqual(r.authors,['刘霞']);
  assert.equal(r.publishedAt,'2026-12-21');
  assert.equal(r.bodyText,paras.join('\n\n'));
});

test('a premature html close does not hide a titled article outside the navigation body', async () => {
  const title = '今年工业生产数据发布';
  const text = '为了解今年工业生产数据的变化，记者走访了相关企业，对这些数据进行了详细的研究和分析。';
  const h = `<html><head><title>${title}_要闻</title><meta name="author" content="站点编辑"></head>
    <body><div>导航</div></html><div class="article"><h1>${title}</h1><p>新华社记者王明、李晶</p>
    <p>${text}</p><p>${text}这是第二段。</p></div>`;
  const r = await extract(h);
  assert.equal(r.title, title);
  assert.deepEqual(r.authors,['王明','李晶']);
  assert.match(r.bodyText, /这是第二段/);
  assert.equal((await extract(h.replace('<title>'+title, '<title>网站首页'))).isArticle,false);
});

test('a Chinese discussion with table replies keeps the thread and skips pagination', async () => {
  const name = '大家在用什么开发工具';
  const replies = Array.from({length:52}, (_,i) => `<div class="cell" id="r_${i+1}"><table><tr><td><a href="/member/u${i}">u${i}</a> 1 天前 ${i+1}<div class="reply_content">第${i+1}条回复，我也试过。</div></td></tr></table></div>`);
  const html = `<head><title>${name} - 讨论</title></head><body><h1>${name}</h1><div class="topic_content"><p>想知道大家最近用的是什么开发工具？</p></div>
    <div id="topic-replies"><div class="ps_container"><table><tr><td><a href="?p=2">下一页</a></td></tr></table></div>${replies.join('')}</div></body>`;
  const r = await extract(html, { url:'https://example.org/t/123' });
  assert.ok(r.isArticle);
  assert.match(r.bodyText, /最近用的是什么开发工具/);
  assert.equal(r.bodyText.match(/条回复/g)?.length,52);
  assert.doesNotMatch(r.bodyText, /下一页/);
  const list = await extract(html.replace(/topic_content/g,'summary').replace(/reply_content/g,'snippet'));
  assert.doesNotMatch(list.bodyText || '', /第52条回复/);
});

test('legacy Chinese blog keeps short stanzas and separates profile, credit and promotions', async () => {
  const heading='山间小记';
  const lines=['云在山头停了一刻。','溪水绕过长桥。','归来的鸟儿落在檐下。'];
  const page=(cls,body)=>`<head><title>${heading}_小林_个人博客</title></head><body>
    <div class="info_nm">小林</div><div id="articlebody"><h2>${heading}</h2><div class="${cls}">${body}</div></div>
    <div>热门文章</div><div class="comment">写得很好！</div></body>`;
  for (const cls of ['articalContent','BNE_cont']) {
    const r=await extract(page(cls,'<p>小林</p><p>小林 / 文</p><p>、、</p>'+lines.map(x=>`<div>${x}</div>`).join('')+'<p>点击进入：课程直播</p>'));
    assert.equal(r.bodyText,lines.join('\n\n'));
    assert.equal(r.title,heading);
    assert.deepEqual(r.authors,['小林']);
  }
  const empty=await extract(page('articalContent','<p>山间小记</p><p>点击进入：课程直播</p>'));
  assert.equal(empty.bodyText,null);
});

test('short CMS forms keep campus news paragraphs without preserving search forms', async () => {
  const { trimPage } = await import('../src/zh/prune.js');
  const title = '学校召开年度学术交流会议';
  const story = Array.from({length:5},(_,i)=>`<p>第${i}位代表在本次交流会议上分享了所在院系的研究成果，并与在场的青年学生一起交流了自己的学习经验和感受。</p>`).join('');
  const html = `<head><title>${title}</title></head><body><form role="search">搜索本站</form><form><h1>${title}</h1><div class="v_news_content">${story}</div></form></body>`;
  assert.doesNotMatch(trimPage(html),/搜索本站|<form\b/);
  assert.doesNotMatch(trimPage(html.replace('<form><h1>', '<form><input type="text"><h1>')), /第0位代表/);
  const r=await extract(html);
  assert.match(r.bodyText,/第0位代表/);
  assert.match(r.bodyText,/第4位代表/);
});

test('a titled Chinese article can start with a table of notes', async () => {
  const name='研究笔记';
  const rows=Array.from({length:12}, (_,i)=>`<tr><td>第${i+1}次观察</td><td>记录当天所有温度变化，根据实验环境和天气条件进行修正。</td></tr>`);
  const html=`<head><title>${name}</title></head><body><article><h2>${name}</h2><section class="article-content"><table>${rows.join('')}</table><p>以上就是这次的全部实验过程。</p></section></article><h2>相关文章</h2><a href="/other">其他研究</a></body>`;
  const r=await extract(html);
  assert.match(r.bodyText,/第12次观察/);
  assert.match(r.bodyText,/全部实验过程/);
  assert.doesNotMatch(r.bodyText,/其他研究/);
});

test("Chinese articles prefer the page headline to a masthead and recover explicit credits", async () => {
  const name = "中文网站怎样区分正文与导航";
  const story = Array.from({ length: 6 }, (_, i) => `<p>第${i}段介绍了怎样核对正文，遇到同一份网页有多个标题时，需要结合网页标题和文章里的实际标题进行判断。</p>`).join("");
  const page = (meta, by) => `<html><head><title>${name} – 博客</title>${meta}</head><body><header><h1>博客</h1></header><article><h1>${name}</h1>${by}${story}</article></body></html>`;
  const r = await extract(page('<meta name="author" content="小明">', ''));
  assert.equal(r.title, name);
  assert.deepEqual(r.authors, ["小明"]);
  assert.deepEqual((await extract(page('', '<p>文｜张三&amp;李四</p>'))).authors, ["张三", "李四"]);
});

test("Chinese credits separate people from editorial roles, dates and the source", async () => {
  const headline = "如何核对新闻报道中的信息";
  const paragraph = `<p>${"记者团队对每一个细节进行了复核，并查阅了多份原始记录。".repeat(4)}</p>`;
  const page = extra => `<title>${headline}</title><article><h1>${headline}</h1>${extra}${paragraph.repeat(5)}</article>`;
  for (const [credit, authors] of [
    ["<p>作者：安卓 责编：徐燕燕</p>", ["安卓"]],
    [paragraph.repeat(8) + '<div>文字：陈一、李青 摄影：张文 编辑：李晓</div>', ['陈一','李青']],
    [paragraph.repeat(8) + '<aside class="related"><p>作者：李林</p></aside>', []],
    [paragraph.repeat(8) + '<p>作者：张三</p><p>作者：李四</p>', []],
    [paragraph + "<div>文/林妍溱 | 2026-12-18 發表</div>", ["林妍溱"]],
    ["<ul><li>Author, 王明（Ming Wang）</li><li>Role, 记者</li></ul>", ["王明（Ming Wang）"]],
    ['<div class="byline"><address>MURPHY ZHAO, 艾莎</address></div>', ["MURPHY ZHAO", "艾莎"]],
    ['<p><a rel="author" href="/writer">李晓</a> 2026-12-20 来源：日报</p>', ["李晓"]],
    ["<p>来源：某报 责编：李明</p>", []],
  ]) assert.deepEqual((await extract(page(credit))).authors, authors, credit);
});

test("short news keeps the source on a new line in the same paragraph", async () => {
  const headline = "一项新的研究公布了实验结果";
  const news = "研究人员今天公布了他们的实验结果，并对观察到的现象提供了新的解释。团队还公布了实验方法，希望其他研究人员能够独立复现这项实验，进一步验证他们的结论。";
  const r = await extract(`<title>${headline}</title><article><h2>${headline}</h2><div>小张 (123)发表于 2026年12月13日</div><div>${news}<br><br>https://example.org/source<br>https://example.org/data</div><h3>相关推荐</h3><p>https://example.org/ad</p></article>`);
  assert.ok(r.bodyText?.includes(news));
  assert.deepEqual(r.references.map(a=>a.url), ["https://example.org/source", "https://example.org/data"]);
  assert.deepEqual(r.authors, ["小张"]);
});

test("Chinese prose links stay separate from citations and recommendations", async () => {
  const story = `<p>研究团队在实验中发现，<a href="../data">开放数据</a>是核对结论的重要依据。完整说明见<a href="/paper">论文原文</a>。<a href="#fn1">注释</a><a hidden href="/hidden">隐藏</a><a href="javascript:void(0)">更多</a></p>`;
  const html = `<article><h1>如何使用开放数据验证一项研究</h1>${story.repeat(6)}
    <h2>参考文献</h2><ol><li><a href="/paper">论文原文</a></li></ol>
    <h2>相关推荐</h2><ul><li><a href="/data">往期文章</a></li><li><a href="/ad">其他文章</a></li></ul></article>`;
  const r = await extract(html, { url: "https://example.org/news/post" });
  assert.deepEqual(r.references.map(a => a.url), ["https://example.org/paper"]);
  assert.deepEqual(r.inlineLinks.map(a => [a.url, a.text]), [["https://example.org/data", "开放数据"]]);
  assert.ok(r.inlineLinks.every(a => r.bodyBlockIds.includes(a.blockId)));
});

test("citations keep their URLs and order without swallowing recommendations", async () => {
  const url = "https://example.org/blog/post";
  const html = `<article><h1>${title}</h1><p>普通链接 <a href="/inline">正文讨论</a></p>${body}
    <h2>参考文献</h2><ol>
      <li><a href="/paper">论文</a></li><li><a href="/paper">重复链接</a></li>
      <li hidden><a href="/private">隐藏链接</a></li>
      <li><a href="javascript:void(0)">无效协议</a></li>
      <li><a href="../data">原始数据</a></li></ol>
    <h3>相关推荐</h3><ul><li><a href="/ad">课程推荐</a></li></ul></article>`;
  const r = await extract(html, { url });
  assert.deepEqual(r.references.map(x => x.url), ["https://example.org/paper", "https://example.org/data"]);
  assert.ok(r.references.every(x => r.bodyBlockIds.includes(x.blockId)));
  assert.match(r.bodyText, /原始数据/);
  assert.doesNotMatch(r.bodyText, /课程推荐|隐藏链接/);
});

test("a cited footnote survives an aside and excludes the backlink", async () => {
  const { references } = await extract(`<article><h1>${title}</h1>${body}
    <p>Additional evidence from our published report.<sup><a href="#fn1">1</a></sup></p>
    <aside class="footnotes"><ol><li id="fn1"><a href="https://example.org/report">Report</a>
    <a role="doc-backlink" href="#back">back</a></li></ol></aside></article>`);
  assert.deepEqual(references.map(x => x.text), ["Report"]);
});

test("plain URLs and inline sources stop at the next section", async () => {
  const r = await extract(`<article><h1>${title}</h1>${body}
    <p>参考链接：</p><p>[1] https://example.com/paper。</p>
    <h2>附录</h2><p><a href="https://example.com/other">说明</a></p>
    <p>資料來源：<a href="https://example.com/raw">報告</a></p></article>`);
  assert.deepEqual(r.references.map(x => x.url), ["https://example.com/paper", "https://example.com/raw"]);
});

test("a second article and a recommendation list do not supply citations", async () => {
  const html = `<head><link rel="canonical" href="/post"></head><body>
    <article><h1>${title}</h1>${body}<h2>引用链接</h2><p>[1] https://example.com/report</p>
    <h2>延伸閱讀</h2><a href="https://example.com/sponsor">赞助商推荐</a></article>
    <article><h2>参考资料</h2><p><a href="https://wrong.example.org">其他文章的论文</a></p></article></body>`;
  const r = await extract(html);
  assert.deepEqual(r.references.map(a => a.url), ["https://example.com/report"]);
});

test("extractMany handles mixed valid and invalid pages", async () => {
  const html = readFileSync(new URL("../../../examples/article.html", import.meta.url), "utf8");
  const batch = await extractMany([html, "not html"], {
    url: "https://example.org/blog/batched-writes",
  });
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].status, "ok");
  assert.equal(batch.results[0].result.title, "Why we batched our writes");
  assert.deepEqual(batch.results[0].result.authors, ["Tae Kim"]);
  assert.equal(batch.results[1].status, "error");
});

import { trimPage } from "../src/zh/prune.js";
import { spanFeatures } from "../src/zh/boundary.js";
import { extractMany as parallel } from "../dist/zh/batch.js";
test("skip chrome while retaining article, footer bylines and structured data", () => {
  const input =
    '<script>const a="<nav>"</script><script type="application/ld+json">{}</script><nav><nav>submenu</nav>bar</nav><form><article>story</article></form><footer class="byline">Writer</footer>';
  const kept = trimPage(input);
  assert.ok(!kept.includes("submenu") && !kept.includes("const a"));
  for (const word of ["ld+json", "story", "Writer"])
    assert.ok(kept.includes(word));
  assert.equal(trimPage("<aside>no closing tag"), "<aside>no closing tag");
});
test("span features use the correct neighbors and never divide by zero", () => {
  const p = [0.2, 0.9, 0.5],
    z = spanFeatures(
      p,
      p.map(() => new Array(29).fill(0)),
    );
  assert.equal(z.length, 135);
  assert.ok(z.every(Number.isFinite));
  assert.ok(Math.abs(z[49] - 0.2) < 1e-6);
  assert.equal(z[50], 0.5);
  assert.ok(spanFeatures([0], [new Array(29).fill(0)]).every(Number.isFinite));
});
test("worker results match single-page inference in order and errors are isolated", async () => {
  const html = "<html><body><p>Example</p></body></html>";
  const batch = await parallel([{ html }, { html: "" }, { html }], {
    workers: 2,
  });
  assert.deepEqual(batch[0].result, await extract(html));
  assert.ok(batch[1].error);
  assert.deepEqual(batch[2], batch[0]);
  assert.deepEqual(await parallel([]), []);
});

test("place nested streamed sections in document order without executing JS", () => {
  const html =
    '<main><template id="B:1"></template></main>' +
    '<div hidden id="S:1"><h1>Title</h1><template id="P:4"></template></div>' +
    '<script>throw Error();$RC("B:1","S:1")</script>' +
    '<div hidden="" id="S:2"><div><p>Body</p></div></div>' +
    '<script>$RS("S:2","P:4")</script><div hidden>Unrelated</div>';
  assert.equal(trimPage(html),
    "<main><h1>Title</h1><div><p>Body</p></div></main><div hidden>Unrelated</div>");
});

test("ignore unmatched, unclosed and unconfirmed streamed segments", () => {
  const source = '<template id="P:1"></template><div hidden id="S:1">Text';
  assert.equal(trimPage(source + '</div>'), source + '</div>');
  assert.equal(trimPage(source + '<script>$RS("S:1","P:1")</script>'), source);
  assert.equal(trimPage(source + '</div><script>$RS("S:1","P:3")</script>'), source + '</div>');
});

test("packaged extractor recovers streamed prose and decodes named entities", async () => {
  const text = body.replace("experiment 2", "experiment 2 &copy; &euro;");
  const html = '<article><h1>' + title + '</h1><template id="P:1"></template></article>' +
    '<div hidden id="S:1">' + text + '</div><script>$RS("S:1","P:1")</script>';
  const result = await extract(html);
  assert.equal(result.isArticle, true);
  assert.match(result.bodyText, /experiment 2 © €/);
  assert.match(result.bodyText, /experiment 9/);
});

function block(text, flag, tag = "p") {
  return {
    tag, text, wordCount: 40, linkWordCount: 0,
    context: { inArticle: true, chromeClassFlags: new Set(flag ? [flag] : []) },
  };
}

test("remove repeated runs while preserving short repeats and standalone stories", () => {
  const rows = ["a", "b", "c", "a", "b", "c", "d", "a"].map(x => block(x));
  rows.push(block("comment", "comment"), block("recommendation", "related"));
  const select = b => chooseBlocks(b, b.map(() => 0.99), 0.5);
  assert.deepEqual(select(rows), [0, 1, 2, 6, 7]);
  assert.deepEqual(select(rows.slice(-2)), [0, 1]);
});

test("restore a series of tables under headings, leave isolated panels alone", () => {
  const h = block("Plan", null, "h3"), table = block("Data", null, "table");
  const select = b => chooseBlocks(b, [0.94, 0.3, 0.87, 0.3], 0.5, [1, 0.8, 1, 0.8]);
  assert.deepEqual(select([h, table]), [0]);
  assert.deepEqual(select([h, table, h, table]), [0, 1, 2, 3]);
  assert.deepEqual(select([h, table, h, { ...table, isHidden: true }]), [0, 1, 2]);
});

test("a story with no spaces between Japanese words survives the page gate", async () => {
  const paragraph =
    "東京の公園では今朝から地域の住民が集まり、新しい遊歩道に沿って木を植えました。" +
    "子どもたちは苗木の育て方を学び、来年の春にも観察を続ける予定です。";
  const paragraphs = Array.from({ length: 6 }, (_, i) =>
    "<p>第" + (i + 1) + "回の活動です。" + paragraph + "</p>");
  const heading = "地域の公園で住民が植樹";
  const result = await extract(
    '<html lang="ja"><head><title>' + heading + "</title></head><body>" +
    "<article><h1>" + heading + "</h1>" + paragraphs.join("") + "</article></body></html>",
  );
  assert.equal(result.isArticle, true);
  assert.ok(result.bodyText.includes("第1回の活動です。" + paragraph));
  assert.ok(result.bodyText.includes("第6回の活動です。" + paragraph));
});

test("a brief article keeps its ending and omits the trailing navigation", async () => {
  const lead = "Servers distribute jobs across a queue. Each worker runs one job and records the outcome.";
  const end = "An independent monitor retries work if a machine stops responding before its deadline.";
  const html = "<html><head><title>" + title + "</title></head><body>" +
    "<article><h1>" + title + "</h1><p>" + lead + "</p><p>" + end +
    "</p></article><nav><a href='/more'>Read more stories</a></nav></body></html>";
  const result = await extract(html);
  assert.ok(result.bodyText.includes(lead));
  assert.ok(result.bodyText.endsWith(end));
});

test("both entry points use this package's release and checkpoint", async () => {
  const read = path => readFileSync(new URL(path, import.meta.url));
  const { name, version } = JSON.parse(read("../package.json"));
  const browser = await import("../dist/zh/browser.js");
  const node = await import("../dist/zh/index.js");
  const versionId = name + "-" + version;
  assert.equal(node.modelVersion, versionId);
  assert.equal(browser.modelVersion, versionId);
  const weights = read("../weights/tiny.bin");
  assert.deepEqual(weights, read("../dist/zh/tiny.bin"));
  assert.deepEqual(read("../weights/zh.bin"), read("../dist/zh/zh.bin"));
  await browser.init("data:application/octet-stream;base64," + weights.toString("base64"));
  const input = "<article><h1>" + title + "</h1>" + body + "</article>";
  assert.deepEqual(await node.extract(input), await browser.extract(input));
  assert.equal((await node.extractMany([input])).modelVersion, versionId);
  const short = '<p>溪水绕过长桥。</p>';
  const rejected = await node.extract(short);
  assert.equal(rejected.isArticle, false);
  assert.equal(rejected.bodyText, null);
  for (const api of [node, browser]) {
    const restored = await api.extract(short, { allowNonArticle: true });
    assert.equal(restored.isArticle, false);
    assert.equal(restored.isArticleConfidence, rejected.isArticleConfidence);
    assert.equal(restored.bodyText, '溪水绕过长桥。');
  }
});

test("a nested banner and quoted email do not hide an essay or date it", async () => {
  const html = `<head><title>${title}</title></head><body>
    <table><tr><td><img></td><td><table><tr><td><font>
    <table><tr><td><img>Apply for <a href="/signup">startup funding</a></td></tr></table>
    <p>March 2011<br><br>${body.replaceAll("</p><p>", "<br><br>").slice(3, -4)}</p>
    <pre>From: Alice
Date: Fri, Jan 23, 2009
An earlier note that belongs in the essay.</pre>
    </font></td></tr></table></td></tr></table></body>`;
  const r = await extract(html);
  assert.equal(r.isArticle, true);
  assert.equal(r.title, title);
  assert.equal(r.publishedAt, null);
  assert.doesNotMatch(r.bodyText, /startup funding|March 2011/);
  assert.match(r.bodyText, /experiment 0/);
  assert.match(r.bodyText, /experiment 9/);
  assert.match(r.bodyText, /An earlier note/);
});

test('default entry uses the Chinese body model and returns clean rich content', async () => {
  const html = `<html lang="zh-CN"><head><title>闭包测试</title></head><body><article>
    <h1>闭包测试</h1>
    <p>闭包是由函数和函数周围状态组合而成的，开头定义不能被删掉。</p>
    <h2>词法作用域</h2>
    <p>注意下面的示例代码：</p>
    <pre><code class="language-js">function init() { return 1; }</code></pre>
    <p>这段解释说明代码如何工作，以及为什么开头内容非常重要。</p>
    <p>最后一段继续补充细节，确保正文长度足够被模型识别为文章内容。</p>
  </article></body></html>`;
  const url = "https://example.org/zh/closure";
  const node = await import("../dist/index.js");
  const browser = await import("../dist/browser.js");
  for (const api of [node, browser]) {
    const r = await api.extract(html, { url, formats: ["html", "text", "markdown"] });
    assert.match(r.bodyText, /开头定义不能被删掉/);
    assert.match(r.bodyText, /词法作用域/);
    assert.match(r.bodyText, /function init/);
    assert.match(r.html, /<h2>词法作用域<\/h2>/);
    assert.match(r.markdown, /```js\nfunction init/);
    assert.equal(r.codeBlocks.length, 1);
  }
});

test('main entry upgrades a Chinese page only when the upstream body loses its lead', async () => {
  const { createMainExtractor } = await import("../src/main-common.js");
  class FakeError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const baseBody = "第二段开始解释代码的行为和返回值，并继续说明后面的实践方法。";
  const head = "闭包是由函数以及声明该函数的词法环境组合而成的，理解这个定义需要先看作用域、变量绑定和函数对象之间的关系，然后再看函数在创建时如何捕获外部环境，以及闭包为什么在异步回调和事件处理里非常常见，";
  const base = {
    ExtractError: FakeError,
    modelVersion: "webxtract-0.0.7",
    async extract(html, options) {
      const out = { modelVersion: "webxtract-0.0.7", bodyText: baseBody };
      if (options?.formats?.includes("html")) out.html = `<p>${baseBody}</p>`;
      if (options?.formats?.includes("markdown")) out.markdown = baseBody;
      return out;
    },
    async extractMany() { throw Error("unused"); },
  };
  const zh = {
    async extractDetailed() {
      return {
        modelVersion: "webxtract-0.0.7",
        bodyText: head + baseBody,
        html: `<p>${head}</p><p>${baseBody}</p>`,
        markdown: head + "\n\n" + baseBody,
        bodyBlockIds: [0, 1],
        bodyConfidence: 0.9,
        references: [],
        inlineLinks: [{ url: "https://example.org/ref", text: "参考", blockId: 1 }],
        images: [],
        codeBlocks: [],
        wordCount: 30,
      };
    },
  };
  const main = createMainExtractor(base, zh);
  const html = `<html lang="zh-CN"><body><p>${head}${baseBody}</p></body></html>`;
  const r = await main.extract(html, { url: "https://example.org/a", formats: ["html", "text", "markdown"] });
  assert.equal(r.bodyText, head + baseBody);
  assert.match(r.html, new RegExp(head.slice(0, 12)));
  assert.match(r.markdown, new RegExp(head.slice(0, 12)));
  assert.deepEqual(r.bodyBlockIds, [0, 1]);
  assert.equal(r.inlineLinks.length, 1);
});
