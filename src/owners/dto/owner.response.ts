import { ApiProperty } from '@nestjs/swagger';
import type { Owner } from '../../database/entities/owner.entity.js';

export class OwnerResponse {
  @ApiProperty()
  ownersPid: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static from(owner: Owner): OwnerResponse {
    return {
      ownersPid: owner.ownersPid,
      name: owner.name,
      email: owner.email,
      createdAt: owner.createdAt,
      updatedAt: owner.updatedAt,
    };
  }
}

export class OwnerPage {
  @ApiProperty({ type: [OwnerResponse] })
  data: OwnerResponse[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as ?cursor= for the next page; null on the last page',
  })
  nextCursor: string | null;
}
