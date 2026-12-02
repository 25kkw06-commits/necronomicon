const KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "while", "for", "do",
  "break", "continue", "switch", "case", "default", "new", "throw", "try", "catch", "true", "false", "null", "undefined",
]);

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Minimal JS highlighter: escapes everything, wraps comments/strings/numbers/keywords in spans. */
export function highlightJs(src: string): string {
  const token = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b/g;
  let out = "";
  let last = 0;
  for (const m of src.matchAll(token)) {
    out += escape(src.slice(last, m.index));
    const [text, comment, str, num, word] = m;
    if (comment) out += `<span class="t-com">${escape(text)}</span>`;
    else if (str) out += `<span class="t-str">${escape(text)}</span>`;
    else if (num) out += `<span class="t-num">${text}</span>`;
    else if (word && KEYWORDS.has(word)) out += `<span class="t-kw">${text}</span>`;
    else out += escape(text);
    last = m.index! + text.length;
  }
  return out + escape(src.slice(last));
}
