import {day, matchText, names, normalize} from './metrics.mjs';

export function measure(gold, result) {
  const {precision, recall, f1} = matchText(gold, result);
  const f2 = precision && recall ? 5 * precision * recall / (4 * precision + recall) : 0;
  return {precision, recall, f1, f2};
}

export function fieldMetrics(gold, v) {
  const truth = gold.authors == null ? null : names(gold.authors), actual = names(v.authors);
  const yes = truth === null ? null : !!truth;
  return {
    title: normalize(gold.title) ? +(normalize(gold.title) === normalize(v.title)) : null,
    date: day(gold.date) ? +(day(gold.date) === day(v.date)) : null,
    site: normalize(gold.site) ? +(normalize(gold.site) === normalize(v.site)) : null,
    author: yes ? +(actual === truth) : null,
    authorRecall: yes ? truth.split('|').filter(n => actual.split('|').includes(n)).length / truth.split('|').length : null,
    falseCredit: yes === false ? +!!actual : null,
    wrongCredit: yes ? +(!!actual && actual !== truth) : null,
  };
}
