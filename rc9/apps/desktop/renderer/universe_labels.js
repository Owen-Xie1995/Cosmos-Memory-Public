// Screen-space captions only. This helper never changes star positions, graph
// records, sources, or links. Omitted captions remain available in the rail and
// inspector; screen proximity is not a relationship.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const intersects = (a, b, gap) => a.x < b.x + b.width + gap &&
  a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function ellipsizeUniverseLabel(value, maxWidth, measure, style = {}) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim();
  if (!text || !finite(maxWidth) || maxWidth <= 0) return '';
  if (measure(text, style) <= maxWidth) return text;
  const suffix = '…';
  if (measure(suffix, style) > maxWidth) return '';
  // Code points keep surrogate pairs intact. Titles in the data remain whole.
  const chars = Array.from(text);
  let low = 0, high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(chars.slice(0, middle).join('') + suffix, style) <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return chars.slice(0, low).join('') + suffix;
}

export function layoutUniverseLabels(candidates, {
  width, height, measure, maxWidth = 200, margin = 9, gap = 6, reserved = []
} = {}) {
  if (!finite(width) || !finite(height) || width <= margin * 2 || height <= margin * 2 ||
      typeof measure !== 'function') return [];
  const occupied = reserved.filter(box => [box.x, box.y, box.width, box.height].every(finite) &&
    box.width > 0 && box.height > 0).map(box => ({ ...box }));
  const sorted = candidates.map((candidate, index) => ({ ...candidate, index }))
    .filter(candidate => finite(candidate.x) && finite(candidate.y) && candidate.x >= 0 &&
      candidate.x <= width && candidate.y >= -48 && candidate.y <= height + 48)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) ||
      String(a.id || '').localeCompare(String(b.id || '')) || a.index - b.index);
  const placements = [];
  // Even a dense, expanded graph keeps caption work bounded. Priority sorting
  // happens first, so the selected/hovered memory is never lost to this bound.
  for (const candidate of sorted.slice(0, 240)) {
    const size = clamp(Number(candidate.fontSize) || 11, 8, 24);
    const style = { ...candidate, fontSize: size };
    delete style.index;
    const budget = Math.min(candidate.maxWidth || maxWidth, width - margin * 2 - 8);
    const text = ellipsizeUniverseLabel(candidate.text, budget, measure, style);
    if (!text) continue;
    const textWidth = measure(text, style);
    if (!finite(textWidth) || textWidth < 0) continue;
    const boxWidth = textWidth + 8, boxHeight = size + 8;
    const center = clamp(candidate.x, margin + boxWidth / 2, width - margin - boxWidth / 2);
    const step = boxHeight + gap;
    const offsets = candidate.priority >= 200 ? [0, -step, step, -step * 2, step * 2, -step * 3, step * 3, -step * 4, step * 4] : [0, step, -step];
    const tried = new Set();
    for (const offset of offsets) {
      const baseline = clamp(candidate.y + offset, margin + size + 3, height - margin - 5);
      if (tried.has(baseline)) continue;
      tried.add(baseline);
      const box = { x: center - boxWidth / 2, y: baseline - size - 3, width: boxWidth, height: boxHeight };
      if (occupied.some(other => intersects(box, other, gap))) continue;
      occupied.push(box);
      placements.push({ ...style, text, fullText: String(candidate.text ?? ''),
        truncated: text !== String(candidate.text ?? ''), drawX: center, drawY: baseline, box });
      break;
    }
  }
  return placements;
}
