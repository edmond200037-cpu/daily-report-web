import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloorModel, floorModelRange } from '../../src/app/react-floor-model';

describe('樓層小模型', () => {
  it('範圍含首尾、反向輸入相同，參考層不選取', () => {
    const range = floorModelRange('3F', '5F');
    expect(range.count).toBe(3);
    expect(range.rows).toEqual(floorModelRange('5F', '3F').rows);
    expect(range.rows.filter((row) => 'selected' in row && row.selected)).toHaveLength(3);
    expect(range.rows[0]).toMatchObject({ label: '6FL', selected: false });
    expect(range.rows.at(-1)).toMatchObject({ label: '2FL', selected: false });
  });
  it('地下二樓到二樓共四層，不產生零樓', () => {
    const range = floorModelRange('B2', '2F');
    expect(range.count).toBe(4);
    expect(range.rows.some((row) => 'floor' in row && row.floor === 0)).toBe(false);
    expect(range.rows.filter((row) => 'selected' in row && row.selected)).toHaveLength(4);
  });
  it('單欄或相同樓層只選一層', () => {
    for (const [start, end] of [['3', ''], ['', '3'], ['3', '3']]) expect(floorModelRange(start, end).count).toBe(1);
  });
  it('RF、PH 為屋頂，其他非數字樓層只呈現文字', () => {
    expect(floorModelRange('RF', 'PH')).toMatchObject({ rows: [], roofs: ['RF', 'PH'], count: 0 });
    expect(floorModelRange('MF', 'R9')).toMatchObject({ rows: [], textOnly: ['MF', 'R9'] });
    expect(floorModelRange('3F', 'RF')).toMatchObject({ count: 1, roofs: ['RF'] });
    expect(floorModelRange('未知', '')).toMatchObject({ rows: [], textOnly: ['未知'] });
  });
  it('長區間壓縮且保留端點與地面線，巨大樓數不建立完整陣列', () => {
    for (const [start, end] of [['1', '20'], ['B20', '20'], ['1', '1000000']]) {
      const range = floorModelRange(start, end);
      expect(range.rows.length).toBeLessThanOrEqual(8);
      expect(range.rows.some((row) => 'gap' in row)).toBe(true);
      expect(range.rows.some((row) => 'floor' in row && row.floor === 1)).toBe(true);
      expect(range.rows.some((row) => 'floor' in row && row.floor === -1)).toBe(true);
    }
  });
  it('棟別單獨顯示，讀屏摘要及配色沿用日報 token', () => {
    const onlyBuilding = renderToStaticMarkup(<FloorModel buildingRaw="A棟" startFloorRaw="" endFloorRaw="" />);
    expect(onlyBuilding).toContain('aria-label="A棟"');
    expect(onlyBuilding).not.toContain('<rect');
    const html = renderToStaticMarkup(<FloorModel buildingRaw="A" startFloorRaw="3F" endFloorRaw="5F" />);
    expect(html).toContain('aria-label="A棟，3FL 至 5FL，跨 3 層"');
    expect(html).toContain('var(--color-accent)');
    expect(html).toContain('font-size:var(--font-size-sm)');
    expect(html).not.toContain('viewBox');
    expect(html).not.toMatch(/font-size="\d/);
    expect(html).toContain('width="55%"');
    expect(html).toContain('x="100%"');
  });
});
