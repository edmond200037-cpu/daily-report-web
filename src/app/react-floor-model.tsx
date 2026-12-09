import { comparableFloor, normalizeBuilding, normalizeFloor } from '../daily/floor';

type FloorRow = { floor: number; label: string; selected: boolean } | { gap: true };
const floorLabel = (floor: number) => floor < 0 ? `B${-floor}F` : `${floor}FL`;
// Consecutive ranks omit floor zero: B1F (-1) is immediately below 1FL (0).
const rank = (floor: number) => floor > 0 ? floor - 1 : floor;
const fromRank = (value: number) => value >= 0 ? value + 1 : value;

export function floorModelRange(startRaw: string, endRaw: string) {
  const start = normalizeFloor(startRaw) ?? startRaw.trim();
  const end = normalizeFloor(endRaw) ?? endRaw.trim();
  const values = [start, end].filter(Boolean);
  const numbers = values.map(comparableFloor).filter((n): n is number => n !== null && Number.isSafeInteger(n));
  const roofs = values.filter((value) => value === 'RF' || value === 'PH');
  const textOnly = values.filter((value) => comparableFloor(value) === null && value !== 'RF' && value !== 'PH');
  const rows: FloorRow[] = [];
  let count = 0;
  if (numbers.length) {
    const low = rank(Math.min(...numbers));
    const high = rank(Math.max(...numbers));
    count = high - low + 1;
    const bottom = low - 1;
    const top = high + 1;
    const visible = new Set<number>();
    if (top - bottom + 1 <= 12) {
      for (let n = bottom; n <= top; n++) visible.add(n);
    } else {
      for (let n = 0; n < 4; n++) { visible.add(top - n); visible.add(bottom + n); }
      // Keep both sides of the ground line visible even in compressed ranges.
      if (bottom <= -1 && top >= 0) { visible.add(-1); visible.add(0); }
    }
    let previous: number | undefined;
    for (const n of [...visible].sort((a, b) => b - a)) {
      if (previous !== undefined && previous - n > 1) rows.push({ gap: true });
      rows.push({ floor: fromRank(n), label: floorLabel(fromRank(n)), selected: n >= low && n <= high });
      previous = n;
    }
  }
  return { start, end, count, rows, roofs: [...new Set(roofs)], textOnly: [...new Set(textOnly)] };
}

export function FloorModel({ buildingRaw, startFloorRaw, endFloorRaw }: {
  buildingRaw: string; startFloorRaw: string; endFloorRaw: string;
}) {
  const model = floorModelRange(startFloorRaw, endFloorRaw);
  const building = normalizeBuilding(buildingRaw);
  const title = building ? `${building}棟` : '';
  const summary = [title, [model.start, model.end].filter(Boolean).join(' 至 '), model.count ? `跨 ${model.count} 層` : ''].filter(Boolean).join('，');
  const roofHeight = model.roofs.length ? 16 : 0;
  const step = Math.min(24, 116 / Math.max(1, model.rows.length));
  return (
    <svg data-floor-model role="img" aria-label={summary || '尚未輸入棟與樓層'} viewBox="0 0 120 176"
      style={{ width: '100%', height: '100%', minWidth: 0, color: 'var(--color-text-primary)' }}>
      <text x="60" y="14" textAnchor="middle" fill="currentColor" fontSize="12">
        {title.length > 10 ? `${title.slice(0, 9)}…` : title}
      </text>
      <text x="60" y="30" textAnchor="middle" fill="currentColor" fontSize="11">{model.count ? `跨 ${model.count} 層` : ''}</text>
      {model.roofs.length > 0 && <g>
        <path d="M 12 49 L 34 37 L 56 49 Z" fill="var(--color-accent)" />
        <text x="62" y="47" fill="currentColor" fontSize="11">{model.roofs.join('/')}</text>
      </g>}
      {model.rows.map((row, index) => {
        const y = 38 + roofHeight + index * step;
        if ('gap' in row) return <text key={`gap-${index}`} x="34" y={y + step * .8} textAnchor="middle" fill="currentColor" fontSize="12">⋮</text>;
        return <g key={row.floor}>
          <rect x="12" y={y} width="44" height={step - 2} fill={row.selected ? 'var(--color-accent)' : 'var(--color-border)'} opacity={row.selected ? 1 : .35} />
          <text x="62" y={y + step * .75} fill="currentColor" fontSize="10">{row.label}</text>
          {row.floor === 1 && <line x1="5" x2="111" y1={y + step - 1} y2={y + step - 1} stroke="var(--color-text-secondary)" strokeDasharray="3 2" />}
        </g>;
      })}
      {model.textOnly.map((value, index) => <text key={value} x="60" y={164 + index * 11} textAnchor="middle" fill="currentColor" fontSize="10">{value.length > 16 ? `${value.slice(0, 15)}…` : value}</text>)}
    </svg>
  );
}
