import type { AuditTier } from './types';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function getBadgeColorForTier(tier: AuditTier): string {
  switch (tier) {
    case 'Market-Ready':
      return '#2da44e';
    case 'Resume-Ready':
      return '#0969da';
    case 'Lacking':
      return '#bf8700';
    case 'Total Trash':
      return '#cf222e';
  }
}

export function renderBadgeSvg(
  label: string,
  value: string,
  valueBgHex: string
): string {
  const safeLabel = escapeXml(label);
  const safeValue = escapeXml(value);

  const labelWidth = Math.max(66, Math.round(label.length * 6.8 + 16));
  const valueWidth = Math.max(68, Math.round(value.length * 6.8 + 18));
  const totalWidth = labelWidth + valueWidth;
  const labelX = Math.round(labelWidth / 2);
  const valueX = Math.round(labelWidth + valueWidth / 2);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${safeLabel}: ${safeValue}">`,
    `<title>${safeLabel}: ${safeValue}</title>`,
    `<linearGradient id="s" x2="0" y2="100%">`,
    `<stop offset="0" stop-color="#bbb" stop-opacity=".1"/>`,
    `<stop offset="1" stop-opacity=".1"/>`,
    `</linearGradient>`,
    `<clipPath id="r"><rect width="${totalWidth}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${labelWidth}" height="20" fill="#24292f"/>`,
    `<rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${valueBgHex}"/>`,
    `<rect width="${totalWidth}" height="20" fill="url(#s)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">`,
    `<text x="${labelX}" y="15" fill="#010101" fill-opacity=".3">${safeLabel}</text>`,
    `<text x="${labelX}" y="14" fill="#fff">${safeLabel}</text>`,
    `<text x="${valueX}" y="15" fill="#010101" fill-opacity=".3">${safeValue}</text>`,
    `<text x="${valueX}" y="14" fill="#fff">${safeValue}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export function renderAuditBadgeSvg(score: number, tier: AuditTier): string {
  return renderBadgeSvg(
    'RepoJudge',
    `${score}/100 · ${tier}`,
    getBadgeColorForTier(tier)
  );
}
