(function () {
  if (globalThis.__MAPMIND_IMPORTER_CONTENT_READY__) {
    return;
  }

  globalThis.__MAPMIND_IMPORTER_CONTENT_READY__ = true;

  const REQUEST_ACTION = "mapmind:extract-page-content";
  const RESPONSE_ACTION = "mapmind:page-content";
  const MAX_TEXT_LENGTH = 10000;
  const MIN_CONTENT_LENGTH = 500;
  const MIN_SENTENCE_COUNT = 8;
  const SHORT_SENTENCE_LENGTH = 40;
  const SHORT_SENTENCE_RATIO = 0.6;

  function createExtractionError(code, message) {
    return { code, message };
  }

  function getSourceSelectorHint() {
    if (document.querySelector("article")) {
      return "article";
    }

    if (document.querySelector("main")) {
      return "main";
    }

    return "readability";
  }

  function normalizeExtractedText(rawText) {
    return String(rawText || "")
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getSentenceStats(text) {
    const segments = String(text || "")
      .split(/[.!?\n\u061f\u06d4\u0964\u3002]+/u)
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (segments.length === 0) {
      return {
        count: 0,
        shortRatio: 1
      };
    }

    const shortCount = segments.filter((segment) => segment.length < SHORT_SENTENCE_LENGTH).length;

    return {
      count: segments.length,
      shortRatio: shortCount / segments.length
    };
  }

  function validateQuality(text) {
    if (text.length < MIN_CONTENT_LENGTH) {
      throw createExtractionError(
        "low_quality_content",
        "This page does not contain enough readable article text to extract notes."
      );
    }

    const sentenceStats = getSentenceStats(text);

    if (
      sentenceStats.count >= MIN_SENTENCE_COUNT &&
      sentenceStats.shortRatio >= SHORT_SENTENCE_RATIO
    ) {
      throw createExtractionError(
        "unsupported_page",
        "This page looks more like navigation, search results, or short snippets than a readable article."
      );
    }
  }

  function extractWithReadability() {
    if (typeof Readability !== "function") {
      throw createExtractionError(
        "unsupported_page",
        "Article extraction is not available on this page."
      );
    }

    const clonedDocument = document.cloneNode(true);
    clonedDocument.querySelectorAll('nav, [role="navigation"]').forEach(node => node.remove());
    const reader = new Readability(clonedDocument, {
      charThreshold: MIN_CONTENT_LENGTH
    });
    const article = reader.parse();

    if (!article || !article.textContent) {
      throw createExtractionError(
        "unsupported_page",
        "This page could not be turned into a readable article."
      );
    }

    return article;
  }

  // Email layouts often split a single issue across tables or an embedded document.
  function readNewsletter() {
    const docs = [document];
    for (const frame of document.querySelectorAll("iframe")) {
      if (frame.getClientRects().length && frame.contentDocument?.body) {
        docs.push(frame.contentDocument);
      }
    }

    let best = "";
    for (const doc of docs) {
      const roots = [...doc.querySelectorAll('article, main, [role="main"], [itemprop="articleBody"]')];
      if (!roots.length || doc !== document || doc.querySelector("table")) roots.push(doc.body);
      for (const root of roots) {
        const blocks = [];
        for (const el of root.querySelectorAll("h1,h2,h3,h4,p,li,td,div,blockquote")) {
          if (el.closest('nav,footer,aside,form,[hidden],[aria-hidden="true"],[role="navigation"]') ||
              el.querySelector("p,li,td,div,blockquote,h1,h2,h3,h4") ||
              !el.getClientRects().length || doc.defaultView.getComputedStyle(el).visibility !== "visible") continue;
          const line = normalizeExtractedText(el.innerText);
          if (!line) continue;
          const linked = Array.from(el.querySelectorAll("a")).reduce((n, a) => n + a.innerText.length, 0);
          if (linked < line.length * 0.6) blocks.push(line);
        }

        // Require substantial prose even when an issue has many short headings.
        const prose = blocks.filter(line => line.length >= 80 && /[.!?。！？]/u.test(line));
        const text = blocks.join("\n\n");
        if (prose.join(" ").length >= MIN_CONTENT_LENGTH && text.length > best.length) best = text;
      }
    }
    return best;
  }

  // Rendered text also covers inline spans, open shadow content and mixed table cells.
  function renderedIssue() {
    const root = document.querySelector("main, article") || document.body;
    const text = normalizeExtractedText(root?.innerText);
    const prose = text.split("\n").filter(line => line.length >= 60 && /[.!?。！？]/u.test(line));
    return prose.join(" ").length >= 200 ? text : "";
  }

  // A sandboxed issue can expose inline HTML even when contentDocument is null.
  // Keep markup inert and local. Never request a frame URL or run its scripts.
  function readBrewIssue() {
    let best = "";
    for (const frame of document.querySelectorAll("iframe[srcdoc]")) {
      if (frame.offsetWidth < 250 || frame.offsetHeight < 120 ||
          getComputedStyle(frame).visibility !== "visible") continue;
      const template = document.createElement("template");
      template.innerHTML = frame.srcdoc;
      const fragment = template.content;
      fragment.querySelectorAll(
        'head,script,style,noscript,nav,footer,form,[hidden],[aria-hidden="true"]'
      ).forEach(node => node.remove());
      fragment.querySelectorAll("br,p,li,div,h1,h2,h3,h4,td,tr").forEach(node => node.after("\n"));
      const text = normalizeExtractedText(fragment.textContent);
      const prose = text.split("\n").filter(line => line.length >= 60 && /[.!?]/.test(line));
      if (prose.join(" ").length >= 200 && text.length > best.length) best = text;
    }
    return best;
  }

  function extractPageContent(messageIsIssue) {
    const selected = window.getSelection()?.toString().trim();
    if (selected?.length >= 40) {
      return {
        title: document.title, text: selected.slice(0, MAX_TEXT_LENGTH),
        sourceSelector: "selection", charCount: selected.length,
        wasTruncated: selected.length > MAX_TEXT_LENGTH
      };
    }
    const embedded = messageIsIssue && window === window.top ? readBrewIssue() : "";
    let article;
    let normalizedText;
    let sourceSelector = getSourceSelectorHint();
    try {
      article = extractWithReadability();
      normalizedText = normalizeExtractedText(article.textContent);
      validateQuality(normalizedText);
    } catch (error) {
      normalizedText = readNewsletter() || renderedIssue() || embedded;
      if (!normalizedText) throw error;
      sourceSelector = "newsletter";
    }

    if (messageIsIssue) {
      const rendered = renderedIssue();
      if (rendered.length > normalizedText.length) {
        normalizedText = rendered;
        sourceSelector = "newsletter";
      }
    }

    if (embedded && embedded.length >= normalizedText.length) {
      normalizedText = embedded;
      sourceSelector = "frame";
    }

    const wasTruncated = normalizedText.length > MAX_TEXT_LENGTH;
    const text = wasTruncated ? normalizedText.slice(0, MAX_TEXT_LENGTH).trimEnd() : normalizedText;

    return {
      title: String(article?.title || document.title || location.hostname || "Untitled page").trim(),
      text,
      sourceSelector,
      charCount: normalizedText.length,
      wasTruncated
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.action !== REQUEST_ACTION) {
      return;
    }

    // Only inspect subframes on explicit issue requests, skipping tiny embeds.
    if (window !== window.top && (!message.issue || innerWidth < 250 || innerHeight < 120)) return;
    try {
      const payload = extractPageContent(message.issue);
      chrome.runtime.sendMessage({
        action: RESPONSE_ACTION,
        requestId: message.requestId,
        payload
      });
      sendResponse({ ok: true });
    } catch (error) {
      const normalizedError =
        error && typeof error === "object" && "code" in error
          ? error
          : createExtractionError(
              "generic_error",
              error instanceof Error ? error.message : "Failed to extract page content"
            );

      chrome.runtime.sendMessage({
        action: RESPONSE_ACTION,
        requestId: message.requestId,
        error: normalizedError
      });
      sendResponse({ ok: false });
    }
  });
})();
