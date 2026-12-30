// Shared by the popup, content scripts (including reinjection) and service worker.
globalThis.mapMindLimit = function (source) {
  const input = String(source || "").trim();
  // Bound unusually long unbroken text as well as ordinary prose.
  const maxChars = 40000;
  const maxWords = 3000;
  let end = Math.min(input.length, maxChars);
  let words = 0;
  for (const match of input.slice(0, end).matchAll(/\S+/gu)) {
    if (words === maxWords) {
      end = match.index;
      break;
    }
    words++;
  }
  if (end < input.length && /[\uD800-\uDBFF]/.test(input[end - 1])) end--;
  return { text: input.slice(0, end).trimEnd(), words, wasTruncated: end < input.length };
};
