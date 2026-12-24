import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import {
  WORKSPACE_HEADER,
  WorkspaceGuard,
  WorkspaceId,
} from '../../common/workspace-id.decorator.js';
import { CreateOwnerDto } from '../dto/create-owner.dto.js';
import { OwnerPage, OwnerResponse } from '../dto/owner.response.js';
import { OwnersService } from '../services/owners.service.js';

@ApiTags('owners')
@ApiHeader({ name: WORKSPACE_HEADER, required: true, description: 'Tenant id' })
@ApiBadRequestResponse({ description: 'Invalid input or missing header' })
@ApiNotFoundResponse({
  description: 'Workspace not found (or resource not found)',
})
@UseGuards(WorkspaceGuard)
@Controller('owners')
export class OwnersController {
  constructor(private readonly owners: OwnersService) {}

  @Post()
  @ApiCreatedResponse({ type: OwnerResponse })
  @ApiConflictResponse({ description: 'Email already used in this workspace' })
  async create(
    @WorkspaceId() workspacesPid: string,
    @Body() dto: CreateOwnerDto,
  ): Promise<OwnerResponse> {
    return OwnerResponse.from(await this.owners.create(workspacesPid, dto));
  }

  @Get()
  @ApiOkResponse({ type: OwnerPage })
  async list(
    @WorkspaceId() workspacesPid: string,
    @Query() query: PaginationQuery,
  ): Promise<OwnerPage> {
    const page = await this.owners.list(
      workspacesPid,
      query.limit,
      query.cursor,
    );
    return {
      data: page.items.map((item) => OwnerResponse.from(item)),
      nextCursor: page.nextCursor,
    };
  }

  @Get(':ownersPid')
  @ApiOkResponse({ type: OwnerResponse })
  @ApiNotFoundResponse({ description: 'Owner not found' })
  async findOne(
    @WorkspaceId() workspacesPid: string,
    @Param('ownersPid', ParseUUIDPipe) ownersPid: string,
  ): Promise<OwnerResponse> {
    return OwnerResponse.from(
      await this.owners.findOne(workspacesPid, ownersPid),
    );
  }
}
