import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { CopilotMarkdown } from '../CopilotMarkdown';

describe('Copilot Markdown Parser', () => {
  it('renders bold, code, and bullet lists', () => {
    const md = '### Заголовок\n**Важно**: Пациент `Иванов` прибыл.\n- Пункт 1\n- Пункт 2';
    const html = renderToString(<CopilotMarkdown text={md} />);
    assert.ok(html.includes('Заголовок'));
    assert.ok(html.includes('Важно'));
    assert.ok(html.includes('Иванов'));
    assert.ok(html.includes('Пункт 1'));
  });

  it('renders headings h3/h4, horizontal rules, nested bullets, and italic without raw markdown or unsafe HTML', () => {
    const md = [
      '### 3. План лечения (комплексный)',
      '#### **S (Subjective / Жалобы и анамнез)**',
      '* **Изоляция:** коффердам.',
      '  - Воздержаться от горячего.',
      '*Учтён аллергоанамнез пациента.*',
      '---',
      '<script>alert(1)</script>',
    ].join('\n');
    const html = renderToString(<CopilotMarkdown text={md} />);
    assert.ok(html.includes('<h4'));
    assert.ok(html.includes('<h5'));
    assert.ok(html.includes('<hr'));
    assert.ok(html.includes('<ul'));
    assert.ok(html.includes('ml-8'));
    assert.ok(html.includes('<strong'));
    assert.ok(html.includes('<em'));
    assert.equal(html.includes('### '), false);
    assert.equal(html.includes('#### '), false);
    assert.equal(html.includes('**Изоляция:**'), false);
    assert.equal(html.includes('*Учтён'), false);
    assert.equal(html.includes('---'), false);
    assert.equal(html.includes('<script>'), false);
    assert.ok(html.includes('&lt;script&gt;'));
  });
});
