import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BulkJob } from '../../database/entities/bulk-job.entity.js';
import { Stage } from '../../database/entities/stage.entity.js';
import type { CreateBulkMoveDto } from '../dto/create-bulk-move.dto.js';
import type { SubmitResult } from '../interfaces/submit-result.interface.js';
import { normalizeFilter, requestHash } from '../utils/request-hash.js';

@Injectable()
export class BulkMovesService {
  constructor(
    @InjectRepository(BulkJob) private readonly jobs: Repository<BulkJob>,
    @InjectRepository(Stage) private readonly stages: Repository<Stage>,
  ) {}

  // Records a queued job and returns at once; the worker does the matching
  // and moving. The dedupe state is the (workspaces_pid, idempotency_key)
  // unique index, so it survives restarts and covers concurrent retries.
  async submit(
    workspacesPid: string,
    idempotencyKey: string,
    dto: CreateBulkMoveDto,
  ): Promise<SubmitResult> {
    const filter = normalizeFilter(dto.filter);
    const hash = requestHash(filter, dto.targetStagesPid);

    // A retry is answered from the original job before anything else is
    // checked, so it gets the same answer even if, say, the target stage
    // has been deleted since.
    const existing = await this.jobs.findOneBy({
      workspacesPid,
      idempotencyKey,
    });
    if (existing) {
      return this.replay(existing, hash);
    }

    const targetExists = await this.stages.existsBy({
      workspacesPid,
      stagesPid: dto.targetStagesPid,
      isDeleted: false,
    });
    if (!targetExists) {
      throw new UnprocessableEntityException(
        'Target stage not found in this workspace',
      );
    }

    // ON CONFLICT DO NOTHING: if a concurrent request with the same key won
    // the race, nothing is inserted and we answer from its job instead.
    const inserted = await this.jobs
      .createQueryBuilder()
      .insert()
      .into(BulkJob)
      .values({
        workspacesPid,
        idempotencyKey,
        requestHash: hash,
        filter: { ...filter },
        targetStagesPid: dto.targetStagesPid,
      })
      .orIgnore()
      .returning(['bulkJobsPid'])
      .execute();
    const [row] = inserted.raw as { bulk_jobs_pid: string }[];
    if (!row) {
      const winner = await this.jobs.findOneByOrFail({
        workspacesPid,
        idempotencyKey,
      });
      return this.replay(winner, hash);
    }
    return {
      job: await this.jobs.findOneByOrFail({ bulkJobsPid: row.bulk_jobs_pid }),
      created: true,
    };
  }

  async findOne(workspacesPid: string, bulkJobsPid: string): Promise<BulkJob> {
    const job = await this.jobs.findOneBy({ workspacesPid, bulkJobsPid });
    if (!job) {
      throw new NotFoundException('Bulk move not found');
    }
    return job;
  }

  private replay(job: BulkJob, hash: string): SubmitResult {
    if (job.requestHash !== hash) {
      throw new ConflictException(
        'Idempotency-Key was already used for a different bulk move',
      );
    }
    return { job, created: false };
  }
}
