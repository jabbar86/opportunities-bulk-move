import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateOwnerDto {
  @ApiProperty({ example: 'Ravi Kumar' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @ApiProperty({
    example: 'ravi@acme.test',
    description: 'Unique within the workspace, compared case-insensitively',
  })
  @IsEmail()
  @MaxLength(320)
  email: string;
}
