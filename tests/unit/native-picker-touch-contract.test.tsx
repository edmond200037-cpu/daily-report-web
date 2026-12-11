import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { DateTimeInput } from '@astryxdesign/core/DateTimeInput';
import { describe, expect, it } from 'vitest';
import { sitePaperTheme } from '../../src/themes/site-paper/site-paper.js';
import { siteWaterTheme } from '../../src/themes/site-water.js';

describe('原生日期時間選擇器觸控契約', () => {
  it('兩個 native segment 保留直接子按鈕與 sm 圖示，供共用主題命中區使用', () => {
    const html = renderToStaticMarkup(<DateTimeInput label="量測時間" presentation="native" size="lg" hourFormat="24h" value={undefined} onChange={() => {}} />);
    for (const segment of ['date', 'time']) {
      expect(html).toMatch(new RegExp(`class="astryx-date-time-input-${segment}-segment[^>]*><button[^>]*>`));
    }
    expect(html.match(/class="astryx-icon[^>]*data-size="sm"/g)).toHaveLength(2);
  });

  it.each([
    ['site-paper', sitePaperTheme, 'src/themes/site-paper/site-paper.css'],
    ['site-water', siteWaterTheme, 'src/themes/site-water.css'],
  ] as const)('%s 的兩個 native trigger 使用 44px token 且不被 flex 壓縮', (_name, theme, file) => {
    const css = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    for (const segment of ['date', 'time']) {
      const selector = ':has(input[type="date"], input[type="time"]) > button';
      expect(theme.components?.[`date-time-input-${segment}-segment`]?.base?.[selector]).toEqual({
        minInlineSize: 'var(--spacing-11)',
        minBlockSize: 'var(--spacing-11)',
        flexShrink: '0',
      });
      expect(css).toContain(`.astryx-date-time-input-${segment}-segment${selector}`);
    }
    expect(css).toContain('min-inline-size: var(--spacing-11)');
    expect(css).toContain('min-block-size: var(--spacing-11)');
  });
});
