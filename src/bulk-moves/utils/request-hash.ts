import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { BulkMoveFilterDto } from '../dto/bulk-move-filter.dto.js';
import type { BulkMoveFilter } from '../interfaces/bulk-move-filter.interface.js';

// Builds the stored filter: fields in a fixed order, unset fields dropped and
// dates in one ISO format. Equivalent requests therefore produce identical
// JSON, so retries hash the same.
export function normalizeFilter(dto: BulkMoveFilterDto): BulkMoveFilter {
  const filter: BulkMoveFilter = {};
  if (dto.stagesPid !== undefined) filter.stagesPid = dto.stagesPid;
  if (dto.ownersPid !== undefined) filter.ownersPid = dto.ownersPid;
  if (dto.status !== undefined) filter.status = dto.status;
  if (dto.amountMin !== undefined) filter.amountMin = dto.amountMin;
  if (dto.amountMax !== undefined) filter.amountMax = dto.amountMax;
  if (dto.currency !== undefined) filter.currency = dto.currency;
  if (dto.createdFrom !== undefined) {
    filter.createdFrom = new Date(dto.createdFrom).toISOString();
  }
  if (dto.createdTo !== undefined) {
    filter.createdTo = new Date(dto.createdTo).toISOString();
  }

  if (
    filter.amountMin !== undefined &&
    filter.amountMax !== undefined &&
    filter.amountMin > filter.amountMax
  ) {
    throw new BadRequestException('amountMin must not exceed amountMax');
  }
  if (
    filter.createdFrom !== undefined &&
    filter.createdTo !== undefined &&
    filter.createdFrom > filter.createdTo
  ) {
    throw new BadRequestException('createdFrom must not be after createdTo');
  }
  return filter;
}

// Fingerprint of what the request asks for. The same Idempotency-Key with a
// different fingerprint is a client bug and gets 409 instead of the old job.
export function requestHash(
  filter: BulkMoveFilter,
  targetStagesPid: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ filter, targetStagesPid }))
    .digest('hex');
}
