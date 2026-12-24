import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CreateWorkspaceDto } from '../dto/create-workspace.dto.js';
import { WorkspaceResponse } from '../dto/workspace.response.js';
import { WorkspacesService } from '../services/workspaces.service.js';

// No X-Workspace-Id header here: POST creates the tenant, and GET names it in
// the path.
@ApiTags('workspaces')
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  @ApiCreatedResponse({ type: WorkspaceResponse })
  @ApiBadRequestResponse({ description: 'Invalid input' })
  async create(@Body() dto: CreateWorkspaceDto): Promise<WorkspaceResponse> {
    return WorkspaceResponse.from(await this.workspaces.create(dto));
  }

  @Get(':workspacesPid')
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiNotFoundResponse({ description: 'Workspace not found' })
  async findOne(
    @Param('workspacesPid', ParseUUIDPipe) workspacesPid: string,
  ): Promise<WorkspaceResponse> {
    return WorkspaceResponse.from(await this.workspaces.findOne(workspacesPid));
  }
}
