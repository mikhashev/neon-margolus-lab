import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Terms naming a physical quantity, model or procedure must point at the literature
// (docs/GLOSSARY.md, Mike's call 2026-12-07). This checks that a source is present,
// not that it is the right one; that stays a review question.
//
// A name the project coined has no literature source to cite, and a DOI attached only
// to satisfy this test would be the false citation the naming rule forbids. Such a term
// says so instead: `Project-coined: <why no standard word fits>` in its Defined in line,
// with a reason of its own.
const SOURCED_SECTIONS = new Set(['Model', 'Measurement']);
const LITERATURE = /doi\.org\/|doi:10\.|arxiv\.org\/|arXiv:|openalex\.org\/W/;
const PROJECT_COINED = /Project-coined:\s*\S.{9,}/;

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

function hasSource(term: Term): boolean {
  const line = term.definedIn ?? '';
  return LITERATURE.test(line) || PROJECT_COINED.test(line);
}

describe('docs/GLOSSARY.md literature sources', () => {
  const terms = readTerms(fs.readFileSync(path.resolve(process.cwd(), 'docs/GLOSSARY.md'), 'utf8'));
  const sourced = terms.filter((t) => SOURCED_SECTIONS.has(t.section));

  it('has terms in every section that requires a source', () => {
    for (const section of SOURCED_SECTIONS) {
      expect(sourced.some((t) => t.section === section), section).toBe(true);
    }
  });

  it('gives every Model and Measurement term a DOI, arXiv or OpenAlex source, or a stated project-coined reason', () => {
    const missing = sourced.filter((t) => !hasSource(t)).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it('recognises a term without a source', () => {
    const fixture = ['## Model', '### made-up term', '- **Defined in:** [llms.txt](../public/llms.txt)'].join('\n');
    const [term] = readTerms(fixture);
    expect(hasSource(term)).toBe(false);
  });

  it('accepts a project-coined term only with a reason', () => {
    const withReason = readTerms(
      ['## Measurement', '### coinedName', '- **Defined in:** code. Project-coined: no literature name for this sum-rule check.'].join('\n'),
    );
    const bare = readTerms(['## Measurement', '### coinedName', '- **Defined in:** code. Project-coined:'].join('\n'));
    expect(hasSource(withReason[0])).toBe(true);
    expect(hasSource(bare[0])).toBe(false);
  });
});
