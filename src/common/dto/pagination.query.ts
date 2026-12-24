import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

// Shared ?limit= & ?cursor= query for keyset-paginated lists.
export class PaginationQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 25;

  @ApiPropertyOptional({
    description: 'nextCursor from the previous page; omit for the first page',
  })
  @IsOptional()
  @IsString()
  cursor?: string;
}
