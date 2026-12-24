import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  OPPORTUNITY_STATUSES,
  type OpportunityStatus,
} from '../../database/entities/opportunity.entity.js';

export class CreateOpportunityDto {
  @ApiProperty({ description: 'Stage the deal starts in' })
  @IsUUID()
  stagesPid: string;

  @ApiProperty({ description: 'Owner of the deal' })
  @IsUUID()
  ownersPid: string;

  @ApiProperty({ example: 'Acme renewal' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  name: string;

  @ApiProperty({
    example: 150000,
    description: "Value in the currency's smallest unit (paise, cents)",
  })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMinor: number;

  @ApiProperty({ example: 'INR', description: 'ISO 4217 code' })
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency must be a 3-letter ISO 4217 code',
  })
  currency: string;

  @ApiPropertyOptional({ enum: OPPORTUNITY_STATUSES, default: 'open' })
  @IsOptional()
  @IsIn(OPPORTUNITY_STATUSES)
  status?: OpportunityStatus;
}
