import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { sitePaperTheme } from '../../src/themes/site-paper/site-paper.js';
import { siteWaterTheme } from '../../src/themes/site-water.js';

describe('確認對話框頁尾版面契約', () => {
  it('Astryx 確認框的按鈕區帶有 dialog 容器標記', () => {
    const html = renderToStaticMarkup(<AlertDialog isOpen isInline title="確認操作" description="放棄未儲存內容？" actionLabel="確認" cancelLabel="取消" onAction={() => {}} onOpenChange={() => {}} />);
    expect(html).toMatch(/class="astryx-layout-footer[^>]*data-container="dialog"/);
  });

  it.each([
    ['site-paper', sitePaperTheme, 'src/themes/site-paper/site-paper.css'],
    ['site-water', siteWaterTheme, 'src/themes/site-water.css'],
  ] as const)('%s 的確認框按鈕區保持正常文件流，主頁操作列仍固定', (_name, theme, file) => {
    const footer = theme.components?.['layout-footer'];
    expect(footer?.base?.position).toBe('sticky');
    expect(footer?.['container:dialog']?.position).toBe('static');
    const css = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    expect(css).toMatch(/\.astryx-layout-footer\[data-container="dialog"\]\s*\{\s*position: static;/);
  });
});
