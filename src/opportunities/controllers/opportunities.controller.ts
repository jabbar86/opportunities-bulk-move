import {
  Body,
  Controller,
  Get,
  HttpCode,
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import {
  WORKSPACE_HEADER,
  WorkspaceGuard,
  WorkspaceId,
} from '../../common/workspace-id.decorator.js';
import { CreateOpportunityDto } from '../dto/create-opportunity.dto.js';
import { MoveOpportunityDto } from '../dto/move-opportunity.dto.js';
import {
  OpportunityPage,
  OpportunityResponse,
} from '../dto/opportunity.response.js';
import { OpportunitiesService } from '../services/opportunities.service.js';

@ApiTags('opportunities')
@ApiHeader({ name: WORKSPACE_HEADER, required: true, description: 'Tenant id' })
@ApiBadRequestResponse({ description: 'Invalid input or missing header' })
@ApiNotFoundResponse({
  description: 'Workspace not found (or resource not found)',
})
@UseGuards(WorkspaceGuard)
@Controller()
export class OpportunitiesController {
  constructor(private readonly opportunities: OpportunitiesService) {}

  @Post('opportunities')
  @ApiCreatedResponse({ type: OpportunityResponse })
  @ApiUnprocessableEntityResponse({
    description: 'Stage or owner not found in this workspace',
  })
  async create(
    @WorkspaceId() workspacesPid: string,
    @Body() dto: CreateOpportunityDto,
  ): Promise<OpportunityResponse> {
    return OpportunityResponse.from(
      await this.opportunities.create(workspacesPid, dto),
    );
  }

  @Post('opportunities/:opportunitiesPid/move')
  @HttpCode(200)
  @ApiOkResponse({ type: OpportunityResponse })
  @ApiNotFoundResponse({ description: 'Opportunity not found' })
  @ApiConflictResponse({ description: 'expectedStageVersion is stale' })
  @ApiUnprocessableEntityResponse({
    description: 'Target stage not found in this workspace',
  })
  async move(
    @WorkspaceId() workspacesPid: string,
    @Param('opportunitiesPid', ParseUUIDPipe) opportunitiesPid: string,
    @Body() dto: MoveOpportunityDto,
  ): Promise<OpportunityResponse> {
    return OpportunityResponse.from(
      await this.opportunities.move(workspacesPid, opportunitiesPid, dto),
    );
  }

  @Get('stages/:stagesPid/opportunities')
  @ApiOkResponse({ type: OpportunityPage })
  async listInStage(
    @WorkspaceId() workspacesPid: string,
    @Param('stagesPid', ParseUUIDPipe) stagesPid: string,
    @Query() query: PaginationQuery,
  ): Promise<OpportunityPage> {
    const page = await this.opportunities.listInStage(
      workspacesPid,
      stagesPid,
      query.limit,
      query.cursor,
    );
    return {
      data: page.items.map((item) => OpportunityResponse.from(item)),
      nextCursor: page.nextCursor,
    };
  }
}
