import type { Owner } from '../../database/entities/owner.entity.js';

export interface OwnerPageResult {
  items: Owner[];
  nextCursor: string | null;
}
