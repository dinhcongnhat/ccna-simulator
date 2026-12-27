import { Fragment, useState } from 'react';
import { useUiPrefs } from '../../i18n/locale';

interface Block {
  kind: 'code' | 'text';
  lang?: string;
  content: string;
}

function splitCodeBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  // A block that is still being written is shown as code already.
  if ((markdown.match(/^\s*```/gm)?.length ?? 0) % 2) markdown += '\n```';
  const regex = /```([^\n`]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ kind: 'text', content: markdown.slice(lastIndex, match.index) });
    }
    blocks.push({ kind: 'code', lang: match[1]?.trim(), content: (match[2] ?? '').replace(/\n$/, '') });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < markdown.length) {
    blocks.push({ kind: 'text', content: markdown.slice(lastIndex) });
  }
  return blocks;
}

function renderInline(text: string) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="ai-inline-code" translate="no">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

/** The name after the fence is the device the commands are for. */
const LANGUAGES = /^(|ios|cli|cisco|cisco-ios|text|txt|plaintext|bash|sh|shell|console|config)$/i;

function CodeBlock({ lang, content }: { lang: string; content: string }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="ai-code-block" translate="no">
      <div className="ai-code-head">
        <span className="ai-code-lang">{LANGUAGES.test(lang) ? 'CLI' : lang}</span>
        <button type="button" className="btn-xs" onClick={() => void handleCopy()}>
          {copied ? (vi ? 'Đã chép ✓' : 'Copied ✓') : vi ? 'Chép' : 'Copy'}
        </button>
      </div>
      <pre>
        <code>{content}</code>
      </pre>
    </div>
  );
}

/**
 * Safe, zero-XSS structured renderer for LLM responses (headings, bullet/numbered lists,
 * blockquotes, inline bold/code, and copyable IOS CLI fenced code blocks).
 */
export function AiMarkdownBody({ text }: { text: string }) {
  const blocks = splitCodeBlocks(text);
  return (
    <div className="ai-md-body">
      {blocks.map((block, bIdx) => {
        if (block.kind === 'code') {
          return <CodeBlock key={bIdx} lang={block.lang ?? ''} content={block.content} />;
        }
        const lines = block.content.trim().split('\n');
        return (
          <div key={bIdx} className="ai-md-text">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="ai-md-spacer" />;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lIdx} className="ai-md-h4">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lIdx} className="ai-md-h3">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h3 key={lIdx} className="ai-md-h3">
                    {renderInline(trimmed.slice(2))}
                  </h3>
                );
              }
              if (trimmed.startsWith('> ')) {
                return (
                  <blockquote key={lIdx} className="ai-md-quote">
                    {renderInline(trimmed.slice(2))}
                  </blockquote>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="ai-md-li">
                    <span aria-hidden="true">•</span>
                    <span>{renderInline(trimmed.replace(/^[-*]\s+/, ''))}</span>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const m = /^(\d+\.)\s+(.*)$/.exec(trimmed);
                return (
                  <div key={lIdx} className="ai-md-li">
                    <strong>{m?.[1]}</strong>
                    <span>{renderInline(m?.[2] ?? trimmed)}</span>
                  </div>
                );
              }
              return (
                <p key={lIdx} className="ai-md-p">
                  {renderInline(trimmed)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
