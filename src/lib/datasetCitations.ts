import type { ResearchDataset } from '../types/synapse';

const HONORIFIC_RE = /^(?:dr\.?|prof\.?|professor|mr\.?|mrs\.?|ms\.?|mx\.?|md|phd)\s+/i;

function stripHonorifics(raw: string): string {
  let cleaned = raw.trim();
  while (HONORIFIC_RE.test(cleaned)) {
    cleaned = cleaned.replace(HONORIFIC_RE, '').trim();
  }
  return cleaned;
}

function parseSingleAuthor(raw: string): { apa: string; bibtex: string; surnameKey: string } {
  const cleaned = stripHonorifics(raw);
  if (!cleaned) {
    return { apa: 'SynapseAtlas Consortium', bibtex: '{SynapseAtlas Consortium}', surnameKey: 'synapseatlas' };
  }

  // Handle "Last, First Middle"
  if (cleaned.includes(',')) {
    const [lastRaw, restRaw = ''] = cleaned.split(',', 2);
    const last = lastRaw.trim();
    const givenParts = restRaw.trim().split(/\s+/).filter(Boolean);
    const initials = givenParts.map((p) => `${p[0].toUpperCase()}.`).join(' ');
    const surnameKey = last.toLowerCase().replace(/[^a-z0-9]/g, '') || 'author';
    return {
      apa: initials ? `${last}, ${initials}` : last,
      bibtex: givenParts.length > 0 ? `${last}, ${givenParts.join(' ')}` : `{${last}}`,
      surnameKey,
    };
  }

  // Handle institutional / consortium names
  if (/\b(consortium|institute|laboratory|lab|university|group|center|centre|synapseatlas)\b/i.test(cleaned)) {
    const key = cleaned.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'synapseatlas';
    return { apa: cleaned, bibtex: `{${cleaned}}`, surnameKey: key };
  }

  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const surnameKey = parts[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'author';
    return { apa: parts[0], bibtex: parts[0], surnameKey };
  }

  const last = parts[parts.length - 1];
  const given = parts.slice(0, -1);
  const initials = given.map((p) => `${p[0].toUpperCase()}.`).join(' ');
  const surnameKey = last.toLowerCase().replace(/[^a-z0-9]/g, '') || 'author';

  return {
    apa: `${last}, ${initials}`,
    bibtex: `${last}, ${given.join(' ')}`,
    surnameKey,
  };
}

function parseAuthors(authorField: string): { apa: string; bibtex: string; firstKey: string } {
  const rawList = authorField
    .split(/\s*(?:;| and | & )\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const parsed = (rawList.length > 0 ? rawList : ['SynapseAtlas Consortium']).map(parseSingleAuthor);
  const firstKey = parsed[0].surnameKey;

  let apa: string;
  if (parsed.length === 1) {
    apa = parsed[0].apa;
  } else if (parsed.length === 2) {
    apa = `${parsed[0].apa}, & ${parsed[1].apa}`;
  } else {
    apa = `${parsed
      .slice(0, -1)
      .map((p) => p.apa)
      .join(', ')}, & ${parsed[parsed.length - 1].apa}`;
  }

  const bibtex = parsed.map((p) => p.bibtex).join(' and ');
  return { apa, bibtex, firstKey };
}

function escapeBibtexValue(value: string): string {
  return value.replace(/[{}]/g, '').replace(/%/g, '\\%').replace(/&/g, '\\&').trim();
}

export function getDatasetYear(dataset: ResearchDataset): number {
  const ts = dataset.updatedAtMs || dataset.createdAtMs || Date.now();
  const y = new Date(ts).getFullYear();
  return Number.isFinite(y) && y > 1970 ? y : new Date().getFullYear();
}

/**
 * Generates an APA 7th edition dataset citation from ResearchDataset metadata.
 */
export function generateApaCitation(dataset: ResearchDataset): string {
  const { apa: authorStr } = parseAuthors(dataset.authorName);
  const year = getDatasetYear(dataset);
  const descriptor =
    dataset.provenance === 'synthetic-demo'
      ? `[Synthetic demonstration dataset; ${dataset.format}]`
      : `[Data set; ${dataset.format}]`;

  const publisher = dataset.institution
    ? `${dataset.institution}; SynapseAtlas Open Research Commons`
    : 'SynapseAtlas Open Research Commons';

  const locator = dataset.doi
    ? `https://doi.org/${dataset.doi.replace(/^https?:\/\/doi\.org\//i, '')}`
    : dataset.sourceUrl
    ? dataset.sourceUrl
    : `Accession ${dataset.accession} (${dataset.license}; SHA-256: ${dataset.sha256.slice(0, 12)})`;

  return `${authorStr} (${year}). ${dataset.title} (Accession ${dataset.accession}) ${descriptor}. ${publisher}. ${locator}`;
}

/**
 * Generates a clean BibTeX @dataset entry from ResearchDataset metadata.
 */
export function generateBibtexCitation(dataset: ResearchDataset): string {
  const { bibtex: authorStr, firstKey } = parseAuthors(dataset.authorName);
  const year = getDatasetYear(dataset);
  const accSlug = dataset.accession.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const citeKey = `${firstKey}${year}_${accSlug || 'dataset'}`;

  const noteParts: string[] = [
    `Accession: ${dataset.accession}`,
    `Format: ${dataset.format}`,
    `Modality: ${dataset.modality}`,
    `Licence: ${dataset.license}`,
    `SHA-256: ${dataset.sha256.slice(0, 16)}`,
  ];
  if (dataset.provenance === 'synthetic-demo') {
    noteParts.unshift('Synthetic demonstration dataset');
  }

  const fields: [string, string][] = [
    ['author', authorStr],
    ['title', `{${escapeBibtexValue(dataset.title)}}`],
    ['year', String(year)],
    ['publisher', escapeBibtexValue(dataset.institution ? `${dataset.institution} via SynapseAtlas` : 'SynapseAtlas Open Research Commons')],
    ['version', escapeBibtexValue(dataset.accession)],
  ];

  if (dataset.doi) {
    fields.push(['doi', escapeBibtexValue(dataset.doi.replace(/^https?:\/\/doi\.org\//i, ''))]);
  }
  if (dataset.sourceUrl) {
    fields.push(['url', dataset.sourceUrl.trim()]);
  }

  fields.push(['keywords', escapeBibtexValue([dataset.primaryDomain, ...dataset.linkedDomains].join(', '))]);
  fields.push(['note', escapeBibtexValue(noteParts.join('; '))]);

  const body = fields.map(([k, v]) => `  ${k.padEnd(10)} = {${v}}`).join(',\n');
  return `@dataset{${citeKey},\n${body}\n}`;
}

export function getCitationFilename(dataset: ResearchDataset, ext: 'bib' | 'txt'): string {
  const slug = dataset.accession.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  return `${slug || 'dataset'}-citation.${ext}`;
}
