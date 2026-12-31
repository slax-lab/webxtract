// Shared main-entry logic: keep the upstream rich extractor for every page,
// and use the Chinese checkpoint's body selection on Chinese pages.
export function createMainExtractor(base, zh) {
  function likelyChinese(html) {
    if (typeof html !== "string" || !html) return false;
    const sample = html.length > 300000 ? html.slice(0, 300000) : html;
    if (/<html\b[^>]*\blang\s*=\s*["']?zh(?:-|["'\s>])/i.test(sample.slice(0, 4096)))
      return true;
    const han = (sample.match(/[\u3400-\u9fff]/g) || []).length;
    if (han < 60) return false;
    const kana = (sample.match(/[\u3040-\u30ff]/g) || []).length;
    return kana < han * 0.2;
  }

  const norm = (text) => (text || "").toLowerCase().replace(/\s+/gu, "");

  function coverage(source, target) {
    if (!source) return 1;
    const counts = new Map();
    for (let i = 0; i + 4 <= target.length; i++) {
      const gram = target.slice(i, i + 4);
      counts.set(gram, (counts.get(gram) || 0) + 1);
    }
    let total = 0, hit = 0;
    for (let i = 0; i + 4 <= source.length; i++) {
      const gram = source.slice(i, i + 4);
      total++;
      const left = counts.get(gram) || 0;
      if (left > 0) { counts.set(gram, left - 1); hit++; }
    }
    return total ? hit / total : 1;
  }

  function shouldUseZh(baseResult, zhResult) {
    const baseText = baseResult?.bodyText ||
      (baseResult?.markdown || "").replace(/[`*_>#]/g, " ") ||
      (baseResult?.html || "").replace(/<[^>]+>/g, " ");
    const zhText = zhResult?.bodyText;
    if (!zhText?.trim()) return false;
    if (!baseText.trim()) return true;
    const b = norm(baseText), z = norm(zhText);
    const probe = b.slice(0, Math.min(40, b.length));
    if (!probe) return false;
    const at = z.indexOf(probe);
    // The main upstream bundle occasionally starts a Chinese article below
    // its lead definition/list. Upgrade only when zh restores a substantial
    // missing lead and still keeps the upstream body otherwise.
    if (at < 60) return false;
    return coverage(b, z) >= 0.9 && z.length >= b.length;
  }

  function merge(baseResult, zhResult, options) {
    const out = { ...baseResult };
    if (!out.title && zhResult.title) {
      out.title = zhResult.title;
      out.titleConfidence = zhResult.titleConfidence;
    }
    if (!out.authors?.length && zhResult.authors?.length) {
      out.authors = zhResult.authors;
      out.authorConfidences = zhResult.authorConfidences || [];
      out.bylineConfidence = zhResult.bylineConfidence;
      out.authorPresence = zhResult.authorPresence;
    }
    if (!out.publishedAt && zhResult.publishedAt) {
      out.publishedAt = zhResult.publishedAt;
      out.publishedAtRaw = zhResult.publishedAtRaw;
      out.publishedAtConfidence = zhResult.publishedAtConfidence;
    }
    out.bodyConfidence = zhResult.bodyConfidence;
    out.bodyBlockIds = zhResult.bodyBlockIds;
    out.references = zhResult.references || [];
    out.inlineLinks = zhResult.inlineLinks || [];
    if ("bodyText" in out) out.bodyText = zhResult.bodyText;
    if ("html" in out) out.html = zhResult.html || out.html;
    if ("markdown" in out) out.markdown = zhResult.markdown || out.markdown;
    if ("author" in out && !out.author) out.author = (out.authors || []).join(", ");
    if ("published" in out && !out.published && out.publishedAt)
      out.published = `${out.publishedAt}T00:00:00.000Z`;
    if ("wordCount" in out) out.wordCount = zhResult.wordCount ?? out.wordCount;
    if ("images" in out && !out.images?.length) out.images = zhResult.images || [];
    if ("codeBlocks" in out) out.codeBlocks = zhResult.codeBlocks || [];
    if (options?.frontmatter === true && "markdown" in out && typeof baseResult.markdown === "string" && baseResult.markdown.startsWith("---\n")) {
      const end = baseResult.markdown.indexOf("\n---\n", 4);
      if (end >= 0) {
        const prefix = baseResult.markdown.slice(0, end + 5)
          .replace(/^word_count: \d+$/m, `word_count: ${zhResult.wordCount ?? out.wordCount}`);
        out.markdown = prefix + out.markdown;
      }
    }
    return out;
  }

  async function extract(html, options) {
    const opts = options ?? {};
    const basePromise = base.extract(html, options);
    if (!likelyChinese(html)) return basePromise;
    const zhPromise = zh.extractDetailed(html, {
      url: opts.url ?? null,
      allowNonArticle: opts.allowNonArticle,
    }).catch(() => null);
    const [baseResult, zhResult] = await Promise.all([basePromise, zhPromise]);
    if (!zhResult || !shouldUseZh(baseResult, zhResult)) return baseResult;
    try {
      return merge(baseResult, zhResult, opts);
    } catch {
      return baseResult;
    }
  }

  async function extractMany(htmls, options) {
    if (!Array.isArray(htmls)) throw new base.ExtractError("invalidInput", "Expected an array");
    const results = [];
    for (const html of htmls) {
      try {
        const { modelVersion: _, ...result } = await extract(html, options);
        results.push({ status: "ok", result });
      } catch (error) {
        results.push({
          status: "error",
          error: {
            code: error instanceof base.ExtractError ? error.code : "internalError",
            message: error?.message ?? String(error),
          },
        });
      }
    }
    return { modelVersion: base.modelVersion, results };
  }

  return { ExtractError: base.ExtractError, modelVersion: base.modelVersion, extract, extractMany };
}
