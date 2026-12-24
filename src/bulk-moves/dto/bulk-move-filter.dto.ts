import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  OPPORTUNITY_STATUSES,
  type OpportunityStatus,
} from '../../database/entities/opportunity.entity.js';

export class BulkMoveFilterDto {
  @ApiPropertyOptional({ description: 'Only deals currently in this stage' })
  @IsOptional()
  @IsUUID()
  stagesPid?: string;

  @ApiPropertyOptional({ description: 'Only deals owned by this owner' })
  @IsOptional()
  @IsUUID()
  ownersPid?: string;

  @ApiPropertyOptional({ enum: OPPORTUNITY_STATUSES })
  @IsOptional()
  @IsIn(OPPORTUNITY_STATUSES)
  status?: OpportunityStatus;

  @ApiPropertyOptional({
    description: 'Minimum amount in minor units (inclusive)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMin?: number;

  @ApiPropertyOptional({
    description: 'Maximum amount in minor units (inclusive)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMax?: number;

  // Amounts in different currencies can't be compared, so a value range must
  // name its currency.
  @ApiPropertyOptional({
    example: 'INR',
    description: 'Required when amountMin or amountMax is set',
  })
  @ValidateIf(
    (filter: BulkMoveFilterDto) =>
      filter.currency !== undefined ||
      filter.amountMin !== undefined ||
      filter.amountMax !== undefined,
  )
  @Matches(/^[A-Z]{3}$/, {
    message:
      'currency must be a 3-letter ISO 4217 code, and is required with amountMin or amountMax',
  })
  currency?: string;

  @ApiPropertyOptional({ description: 'Created at or after (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  createdFrom?: string;

  @ApiPropertyOptional({ description: 'Created at or before (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  createdTo?: string;
}
