import { ApiProperty } from '@nestjs/swagger';
import {
  OPPORTUNITY_STATUSES,
  type Opportunity,
  type OpportunityStatus,
} from '../../database/entities/opportunity.entity.js';

export class OpportunityResponse {
  @ApiProperty()
  opportunitiesPid: string;

  @ApiProperty()
  stagesPid: string;

  @ApiProperty({ description: '+1 on every stage change' })
  stageVersion: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ example: 150000 })
  amountMinor: number;

  @ApiProperty({ example: 'INR' })
  currency: string;

  @ApiProperty({ enum: OPPORTUNITY_STATUSES })
  status: OpportunityStatus;

  @ApiProperty()
  ownersPid: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static from(opportunity: Opportunity): OpportunityResponse {
    return {
      opportunitiesPid: opportunity.opportunitiesPid,
      stagesPid: opportunity.stagesPid,
      stageVersion: opportunity.stageVersion,
      name: opportunity.name,
      // Safe: amounts above Number.MAX_SAFE_INTEGER are rejected on input.
      amountMinor: Number(opportunity.amountMinor),
      currency: opportunity.currency,
      status: opportunity.status,
      ownersPid: opportunity.ownersPid,
      createdAt: opportunity.createdAt,
      updatedAt: opportunity.updatedAt,
    };
  }
}

export class OpportunityPage {
  @ApiProperty({ type: [OpportunityResponse] })
  data: OpportunityResponse[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as ?cursor= for the next page; null on the last page',
  })
  nextCursor: string | null;
}
