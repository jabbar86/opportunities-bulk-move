import type { OpportunityStatus } from '../../database/entities/opportunity.entity.js';

// The filter as stored in bulk_jobs.filter. Every field is optional and they
// combine with AND; an empty filter matches the whole workspace.
export interface BulkMoveFilter {
  stagesPid?: string;
  ownersPid?: string;
  status?: OpportunityStatus;
  // Minor units; only meaningful together with currency.
  amountMin?: number;
  amountMax?: number;
  currency?: string;
  // ISO 8601 timestamps, inclusive.
  createdFrom?: string;
  createdTo?: string;
}
