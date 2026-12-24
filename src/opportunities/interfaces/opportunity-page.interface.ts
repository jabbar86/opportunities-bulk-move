import type { Opportunity } from '../../database/entities/opportunity.entity.js';

export interface OpportunityPageResult {
  items: Opportunity[];
  nextCursor: string | null;
}
