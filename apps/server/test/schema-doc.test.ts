import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { AREAS, readSchemaDoc, renderSchemaDoc } from '../src/tools/schema-doc';

describe('docs/SCHEMA.md', () => {
  it('says what the migrated database is (run `npm run schema-doc` after a migration)', async () => {
    const fromDatabase = await withOwner((db) => renderSchemaDoc((sql, params) => db.query(sql, params)));
    // Compared line by line so that a failure names the table that moved, not 2000 lines of text.
    const written = readSchemaDoc().split('\n');
    const expected = fromDatabase.split('\n');
    const firstDifference = expected.findIndex((line, index) => line !== written[index]);
    expect(firstDifference === -1 ? null : { line: firstDifference + 1, database: expected[firstDifference], file: written[firstDifference] ?? null }).toBeNull();
    expect(written).toHaveLength(expected.length);
  });

  it('describes each table once, in one area', () => {
    const names = AREAS.flatMap((area) => area.tables.map(([name]) => name));
    expect(new Set(names).size).toBe(names.length);
    for (const area of AREAS) for (const [, purpose] of area.tables) expect(purpose.length).toBeGreaterThan(20);
  });
});
