import type { BulkMoveFilter } from '../interfaces/bulk-move-filter.interface.js';

export interface FilterSql {
  // Conditions to AND onto a query over opportunities; empty for no filter.
  conditions: string[];
  parameters: unknown[];
}

// Translates a stored filter into SQL conditions on the opportunities table.
// Column names are fixed here and every value is a bound parameter, numbered
// from firstParameter, so filter contents can never alter the SQL.
export function filterSql(
  filter: BulkMoveFilter,
  firstParameter: number,
): FilterSql {
  const conditions: string[] = [];
  const parameters: unknown[] = [];
  const add = (sql: (placeholder: string) => string, value: unknown) => {
    parameters.push(value);
    conditions.push(sql(`$${firstParameter + parameters.length - 1}`));
  };

  if (filter.stagesPid !== undefined) {
    add((p) => `stages_pid = ${p}::uuid`, filter.stagesPid);
  }
  if (filter.ownersPid !== undefined) {
    add((p) => `owners_pid = ${p}::uuid`, filter.ownersPid);
  }
  if (filter.status !== undefined) {
    add((p) => `status = ${p}`, filter.status);
  }
  if (filter.currency !== undefined) {
    add((p) => `currency = ${p}`, filter.currency);
  }
  if (filter.amountMin !== undefined) {
    add((p) => `amount_minor >= ${p}::bigint`, filter.amountMin);
  }
  if (filter.amountMax !== undefined) {
    add((p) => `amount_minor <= ${p}::bigint`, filter.amountMax);
  }
  if (filter.createdFrom !== undefined) {
    add((p) => `created_at >= ${p}::timestamptz`, filter.createdFrom);
  }
  if (filter.createdTo !== undefined) {
    add((p) => `created_at <= ${p}::timestamptz`, filter.createdTo);
  }
  return { conditions, parameters };
}
