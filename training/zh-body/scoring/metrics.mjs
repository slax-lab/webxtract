export const normalize = text => (text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

export function matchText(expected, actual, width = 4) {
  const a = Array.from(normalize(expected)), b = Array.from(normalize(actual));
  if (!a.length || !b.length) return { precision: 0, recall: 0, f1: 0 };
  const n = Math.min(width, a.length, b.length);
  const counts = new Map();
  for (let i = 0; i <= a.length - n; i++) {
    const gram = a.slice(i, i + n).join('');
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i <= b.length - n; i++) {
    const gram = b.slice(i, i + n).join('');
    if (counts.get(gram)) {
      counts.set(gram, counts.get(gram) - 1);
      matches++;
    }
  }
  const precision = matches / (b.length - n + 1), recall = matches / (a.length - n + 1);
  return { precision, recall, f1: matches ? 2 * precision * recall / (precision + recall) : 0 };
}

export function proseRecall(paragraphs, actual) {
  const prose = text => Array.from(normalize((text || '').replace(/https?:\/\/[^\s<>"'，。；！？、【】「」《》]+/giu, '')));
  const available = new Map();
  let total = 0, matched = 0;
  for (const paragraph of paragraphs) {
    const text = prose(paragraph);
    for (let i = 0; i + 4 <= text.length; i++) {
      const gram = text.slice(i,i+4).join('');
      available.set(gram, (available.get(gram) || 0) + 1);
      total++;
    }
  }
  if (!total) return null;
  const output = prose(actual);
  for (let i = 0; i + 4 <= output.length; i++) {
    const gram = output.slice(i,i+4).join('');
    if (available.get(gram)) {
      available.set(gram, available.get(gram)-1);
      matched++;
    }
  }
  return matched / total;
}

export function names(value) {
  return [...new Set([value].flat().filter(Boolean).flatMap(s => s.replace(/^(?:by\s+|(?:撰文|作者|記者|记者|文)\s*[:：|｜]\s*)/i, '').split(/[,，;；、&]|\s+and\s+/i)).map(normalize).filter(Boolean))].sort().join('|');
}

export function day(value) {
  const m = String(value || '').match(/(\d{4})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

export function targets(text, hrefs, base) {
  const urls = new Set();
  const raw = text.match(/https?:\/\/[^\s<>"'，。；！？、【】「」《》]+/giu) || [];
  for (const ref of [...hrefs, ...raw.map(s => s.replace(/[.,;:）]+$/, ''))]) {
    if (!ref || ref.startsWith('#')) continue;
    try {
      const u = new URL(ref, base);
      if (['http:', 'https:'].includes(u.protocol)) urls.add(u.href);
    } catch {}
  }
  return urls;
}

export function distinctNoise(noise, citations, bodyLinks) {
  return new Set([...noise].filter(url => !citations.has(url) && !bodyLinks.has(url)));
}

export function score(gold, result) {
  const body = matchText(gold.body, result.text);
  const title = matchText(gold.title, result.title, 1).f1;
  const author = gold.authors == null ? null : +(names(gold.authors) === names(result.authors));
  const date = gold.date == null ? null : +(day(result.date) === gold.date);
  const citations = [...gold.citations].filter(u => result.links.has(u)).length;
  const noise = [...gold.noise].filter(u => result.links.has(u)).length;
  return {
    ...body, title, author, date, title90: +(title >= .9), success: +!!result.text.trim(),
    clean: +(body.precision >= .98 && body.recall >= .9),
    all: date == null || author == null ? null : +(title >= .9 && author && date && body.f1 >= .9),
    citations, noise, ms: result.ms,
  };
}

export function summarize(pages, key) {
  const rows = pages.map(p => p.results[key].scores);
  const metrics = {};
  for (const metric of ['success', 'title90', 'author', 'date', 'all', 'precision', 'recall', 'proseRecall', 'f1', 'clean', 'ms']) {
    const values = rows.map(r => r[metric]).filter(Number.isFinite);
    if (!values.length) continue;
    const value = metric === 'ms' ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)] : values.reduce((a,b) => a + b, 0) / values.length;
    metrics[metric] = { n: values.length, value };
  }
  for (const metric of ['citations', 'noise']) {
    const n = pages.reduce((s, p) => s + p[metric].length, 0);
    const hits = rows.reduce((s, r) => s + r[metric], 0);
    if (n) metrics[metric] = { n, hits, value: hits / n };
  }
  return metrics;
}
