import { filterSql } from './filter-sql.js';

describe('filterSql', () => {
  it('returns no conditions for an empty filter', () => {
    expect(filterSql({}, 1)).toEqual({ conditions: [], parameters: [] });
  });

  it('numbers parameters from the given position and never inlines values', () => {
    const result = filterSql(
      {
        stagesPid: 'stage',
        status: 'open',
        currency: "INR' OR 1=1 --",
        amountMin: 100,
        createdTo: '2026-12-31T00:00:00.000Z',
      },
      4,
    );

    expect(result.conditions).toEqual([
      'stages_pid = $4::uuid',
      'status = $5',
      'currency = $6',
      'amount_minor >= $7::bigint',
      'created_at <= $8::timestamptz',
    ]);
    // The hostile value is only ever a parameter, never part of the SQL.
    expect(result.parameters).toEqual([
      'stage',
      'open',
      "INR' OR 1=1 --",
      100,
      '2026-12-31T00:00:00.000Z',
    ]);
  });
});
