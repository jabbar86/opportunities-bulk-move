import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  IDEMPOTENCY_HEADER,
  IdempotencyKey,
} from '../../common/idempotency-key.decorator.js';
import {
  WORKSPACE_HEADER,
  WorkspaceGuard,
  WorkspaceId,
} from '../../common/workspace-id.decorator.js';
import { BulkJobResponse } from '../dto/bulk-job.response.js';
import { CreateBulkMoveDto } from '../dto/create-bulk-move.dto.js';
import { BulkMovesService } from '../services/bulk-moves.service.js';

@ApiTags('bulk-moves')
@ApiHeader({ name: WORKSPACE_HEADER, required: true, description: 'Tenant id' })
@ApiBadRequestResponse({ description: 'Invalid input or missing header' })
@ApiNotFoundResponse({
  description: 'Workspace not found (or resource not found)',
})
@UseGuards(WorkspaceGuard)
@Controller('bulk-moves')
export class BulkMovesController {
  constructor(private readonly bulkMoves: BulkMovesService) {}

  // Sends its own response because the status depends on the outcome, and
  // Nest would otherwise overwrite a status set inside the handler.
  @Post()
  @ApiHeader({
    name: IDEMPOTENCY_HEADER,
    required: true,
    description:
      'Client-chosen key; retries with the same key return the same job',
  })
  @ApiAcceptedResponse({ type: BulkJobResponse, description: 'Job queued' })
  @ApiOkResponse({
    type: BulkJobResponse,
    description: 'Retry of an earlier request: the original job',
  })
  @ApiConflictResponse({
    description: 'Idempotency-Key already used for a different request',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Target stage not found in this workspace',
  })
  async submit(
    @WorkspaceId() workspacesPid: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: CreateBulkMoveDto,
    @Res() res: Response,
  ): Promise<void> {
    const { job, created } = await this.bulkMoves.submit(
      workspacesPid,
      idempotencyKey,
      dto,
    );
    res
      .status(created ? 202 : 200)
      .location(`/bulk-moves/${job.bulkJobsPid}`)
      .json(BulkJobResponse.from(job, await this.bulkMoves.progressOf(job)));
  }

  @Get(':bulkJobsPid')
  @ApiOkResponse({ type: BulkJobResponse })
  @ApiNotFoundResponse({ description: 'Bulk move not found' })
  async findOne(
    @WorkspaceId() workspacesPid: string,
    @Param('bulkJobsPid', ParseUUIDPipe) bulkJobsPid: string,
  ): Promise<BulkJobResponse> {
    const job = await this.bulkMoves.findOne(workspacesPid, bulkJobsPid);
    return BulkJobResponse.from(job, await this.bulkMoves.progressOf(job));
  }
}
