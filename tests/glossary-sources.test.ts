import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Terms naming a physical quantity, model or procedure must point at the literature
// (docs/GLOSSARY.md, Mike's call 2026-12-07). This checks that a source is present,
// not that it is the right one; that stays a review question.
const SOURCED_SECTIONS = new Set(['Model', 'Measurement']);
const LITERATURE = /doi\.org\/|doi:10\.|arxiv\.org\/|arXiv:|openalex\.org\/W/;

interface Term {
  section: string;
  name: string;
  definedIn: string | null;
}

function readTerms(markdown: string): Term[] {
  const terms: Term[] = [];
  let section = '';
  let current: Term | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      section = line.slice(3).trim();
    } else if (line.startsWith('### ')) {
      current = { section, name: line.slice(4).trim(), definedIn: null };
      terms.push(current);
    } else if (current && line.startsWith('- **Defined in:**')) {
      current.definedIn = line;
    }
  }
  return terms;
}

describe('docs/GLOSSARY.md literature sources', () => {
  const terms = readTerms(fs.readFileSync(path.resolve(process.cwd(), 'docs/GLOSSARY.md'), 'utf8'));
  const sourced = terms.filter((t) => SOURCED_SECTIONS.has(t.section));

  it('has terms in every section that requires a source', () => {
    for (const section of SOURCED_SECTIONS) {
      expect(sourced.some((t) => t.section === section), section).toBe(true);
    }
  });

  it('gives every Model and Measurement term a DOI, arXiv or OpenAlex source', () => {
    const missing = sourced.filter((t) => !t.definedIn || !LITERATURE.test(t.definedIn)).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it('recognises a term without a source', () => {
    const fixture = ['## Model', '### made-up term', '- **Defined in:** [llms.txt](../public/llms.txt)'].join('\n');
    const [term] = readTerms(fixture);
    expect(LITERATURE.test(term.definedIn ?? '')).toBe(false);
  });
});
