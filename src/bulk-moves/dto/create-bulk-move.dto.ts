import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsObject, IsUUID, ValidateNested } from 'class-validator';
import { BulkMoveFilterDto } from './bulk-move-filter.dto.js';

export class CreateBulkMoveDto {
  @ApiProperty({
    type: BulkMoveFilterDto,
    description: 'Which deals to move; all fields combine with AND',
  })
  @IsObject()
  @ValidateNested()
  @Type(() => BulkMoveFilterDto)
  filter: BulkMoveFilterDto;

  @ApiProperty({ description: 'Stage every matched deal is moved into' })
  @IsUUID()
  targetStagesPid: string;
}
