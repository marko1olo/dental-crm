import React from 'react';
import { renderInlineMarkdown } from './markdown/renderInlineMarkdown';

export interface CopilotMarkdownProps {
  text: string;
}

export const CopilotMarkdown: React.FC<CopilotMarkdownProps> = ({ text }) => {
  if (!text) return null;

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBlockLines: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: React.ReactNode[] = [];
  let listKeyStart = 0;

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    if (listType === 'ul') {
      elements.push(
        <ul key={`ul-${listKeyStart}`} className="my-1 space-y-0.5 list-disc">
          {listItems}
        </ul>
      );
    } else {
      elements.push(
        <ol key={`ol-${listKeyStart}`} className="my-1 space-y-0.5 list-decimal">
          {listItems}
        </ol>
      );
    }
    listType = null;
    listItems = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      flushList();
      if (inCodeBlock) {
        elements.push(
          <pre
            key={`codeblock-${i}`}
            className="p-3 my-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] text-xs font-mono text-[var(--ink)] overflow-x-auto"
          >
            <code>{codeBlockLines.join('\n')}</code>
          </pre>
        );
        codeBlockLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlockLines.push(line);
      continue;
    }

    if (/^([-*_])(?:\s*\1){2,}$/.test(trimmed)) {
      flushList();
      elements.push(
        <hr key={`hr-${i}`} className="my-2 border-0 border-t border-[var(--line)]" />
      );
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch && headingMatch[1] && headingMatch[2] !== undefined) {
      flushList();
      const level = headingMatch[1].length;
      const content = renderInlineMarkdown(headingMatch[2]);
      if (level === 4) {
        elements.push(
          <h5 key={`h4-${i}`} className="text-xs font-bold text-[var(--ink)] mt-2.5 mb-1">
            {content}
          </h5>
        );
      } else if (level === 3) {
        elements.push(
          <h4 key={`h3-${i}`} className="text-sm font-bold text-[var(--ink)] mt-3 mb-1">
            {content}
          </h4>
        );
      } else if (level === 2) {
        elements.push(
          <h3 key={`h2-${i}`} className="text-base font-bold text-[var(--ink)] mt-3 mb-1">
            {content}
          </h3>
        );
      } else {
        elements.push(
          <h2 key={`h1-${i}`} className="text-lg font-bold text-[var(--ink)] mt-3 mb-1">
            {content}
          </h2>
        );
      }
      continue;
    }

    const bulletMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (bulletMatch && bulletMatch[1] !== undefined && bulletMatch[2] !== undefined) {
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
        listKeyStart = i;
      }
      const indentClass = bulletMatch[1].length >= 2 ? 'ml-8' : 'ml-4';
      listItems.push(
        <li key={`li-${i}`} className={`${indentClass} text-xs text-[var(--ink)] leading-relaxed`}>
          {renderInlineMarkdown(bulletMatch[2])}
        </li>
      );
      continue;
    }

    const orderedMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (orderedMatch && orderedMatch[1] !== undefined && orderedMatch[2] !== undefined) {
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
        listKeyStart = i;
      }
      const indentClass = orderedMatch[1].length >= 2 ? 'ml-8' : 'ml-4';
      listItems.push(
        <li key={`oli-${i}`} className={`${indentClass} text-xs text-[var(--ink)] leading-relaxed`}>
          {renderInlineMarkdown(orderedMatch[2])}
        </li>
      );
      continue;
    }

    flushList();

    if (trimmed === '') {
      elements.push(<div key={`space-${i}`} className="h-1.5" />);
    } else {
      elements.push(
        <p key={`p-${i}`} className="text-xs text-[var(--ink)] leading-relaxed my-1">
          {renderInlineMarkdown(line)}
        </p>
      );
    }
  }

  flushList();

  if (inCodeBlock && codeBlockLines.length > 0) {
    elements.push(
      <pre
        key="codeblock-tail"
        className="p-3 my-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] text-xs font-mono text-[var(--ink)] overflow-x-auto"
      >
        <code>{codeBlockLines.join('\n')}</code>
      </pre>
    );
  }

  return <div className="space-y-0.5 break-words">{elements}</div>;
};
