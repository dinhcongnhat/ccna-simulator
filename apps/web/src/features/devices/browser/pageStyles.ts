// Parse in a detached stylesheet, then rebuild from static layout and typography only.
// Never adopt the source stylesheet or allow a URL-bearing rule into the shadow tree.
const property =
  /^(?:color|background(?:-color|-image|-position[-xy]*|-size|-repeat)?|font(?:-family|-weight|-style|-size|-variant)?|text-(?:align|decoration(?:-\w+)?|transform|indent|shadow|wrap)|line-height|letter-spacing|word-spacing|white-space|word-break|overflow-wrap|vertical-align|box-(?:sizing|shadow)|border(?:-[\w-]+)?|outline(?:-\w+)?|(?:margin|padding)(?:-[\w-]+)?|(?:(?:min|max)-)?(?:width|height)|aspect-ratio|display|gap|(?:column|row)-gap|(?:justify|align|place)-(?:items|self|content)|flex(?:-\w+)?|order|grid(?:-[\w-]+)?|object-fit|opacity|list-style-type|table-layout|overflow(?:-[xy])?|--[\w-]+)$/i;
const fn = /^(?:rgb|rgba|hsl|hsla|linear-gradient|radial-gradient|repeat|minmax|calc|clamp|min|max|fit-content|var)$/i;
function safeValue(value: string) {
  if (!/^[\w\s#%,.'"+*/()-]{1,512}$/.test(value) || value.includes('/*')) return false;
  for (const match of value.matchAll(/([\w-]+)\s*\(/g)) if (!fn.test(match[1]!)) return false;
  return !/repeat\(\s*\d{3}/i.test(value);
}
function filtered(style: CSSStyleDeclaration) {
  const clean = document.createElement('div').style;
  for (const key of Array.from(style).slice(0, 128)) {
    const value = style.getPropertyValue(key);
    if (property.test(key) && safeValue(value)) clean.setProperty(key, value, style.getPropertyPriority(key));
  }
  return clean.cssText;
}
export function applyInline(node: HTMLElement, text: string) {
  const input = document.createElement('div').style;
  input.cssText = text;
  node.style.cssText = filtered(input);
}
export function pageStyles(css: string) {
  const source = new CSSStyleSheet();
  source.replaceSync(css.slice(0, 65536));
  let budget = 160;
  function rules(list: CSSRuleList, media = false): string {
    let output = '';
    for (const rule of Array.from(list)) {
      if (--budget < 0) break;
      if (rule instanceof CSSMediaRule && !media) {
        const condition = rule.conditionText.replace(/^screen\s+and\s+/i, '');
        if (/^\((min|max)-width:\s*[\d.]+(px|em|rem)\)$/.test(condition))
          output += '@container ' + condition + '{' + rules(rule.cssRules, true) + '}';
      }
      if (!(rule instanceof CSSStyleRule)) continue;
      const selector = rule.selectorText.replace(/:root\b/g, 'html');
      if (
        !/^[\w#,.\s*>+~:()-]{1,240}$/.test(selector) ||
        /:(?!first-child\b|last-child\b|nth-child\((?:odd|even|[\dn +\-]+)\)|hover\b|focus\b)/i.test(selector)
      )
        continue;
      output += selector + '{' + filtered(rule.style) + '}';
    }
    return output;
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    'html, body {display:block} body {margin:8px;line-height:1.5;overflow-wrap:anywhere} img {max-width:100%} pre {white-space:pre-wrap} a {color:#235fea;text-decoration:underline} ' +
      rules(source.cssRules),
  );
  return sheet;
}
