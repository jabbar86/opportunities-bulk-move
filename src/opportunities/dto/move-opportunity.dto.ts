import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsUUID, Min } from 'class-validator';

export class MoveOpportunityDto {
  @ApiProperty({ description: 'Stage to move the deal into' })
  @IsUUID()
  toStagesPid: string;

  @ApiPropertyOptional({
    description:
      'stage_version the client last saw. If the deal has moved since, the request fails with 409 instead of overwriting that move.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedStageVersion?: number;
}
