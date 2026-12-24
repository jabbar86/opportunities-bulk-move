import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Opportunity } from '../../database/entities/opportunity.entity.js';
import { Owner } from '../../database/entities/owner.entity.js';
import { StageTransitionsLog } from '../../database/entities/stage-transitions-log.entity.js';
import { Stage } from '../../database/entities/stage.entity.js';
import {
  FOREIGN_KEY_VIOLATION,
  postgresErrorCode,
} from '../../database/postgres.js';
import type { CreateOpportunityDto } from '../dto/create-opportunity.dto.js';
import type { MoveOpportunityDto } from '../dto/move-opportunity.dto.js';
import type { OpportunityPageResult } from '../interfaces/opportunity-page.interface.js';
import { decodeCursor, encodeCursor } from '../utils/page-cursor.js';

@Injectable()
export class OpportunitiesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Opportunity)
    private readonly opportunities: Repository<Opportunity>,
    @InjectRepository(Stage)
    private readonly stages: Repository<Stage>,
    @InjectRepository(Owner)
    private readonly owners: Repository<Owner>,
  ) {}

  async create(
    workspacesPid: string,
    dto: CreateOpportunityDto,
  ): Promise<Opportunity> {
    // Each check covers a deleted row and another workspace's row alike; the
    // composite foreign keys alone would accept a soft-deleted one.
    const [stageExists, ownerExists] = await Promise.all([
      this.stages.existsBy({
        workspacesPid,
        stagesPid: dto.stagesPid,
        isDeleted: false,
      }),
      this.owners.existsBy({
        workspacesPid,
        ownersPid: dto.ownersPid,
        isDeleted: false,
      }),
    ]);
    if (!stageExists) {
      throw new UnprocessableEntityException(
        'Stage not found in this workspace',
      );
    }
    if (!ownerExists) {
      throw new UnprocessableEntityException(
        'Owner not found in this workspace',
      );
    }

    try {
      return await this.opportunities.save(
        this.opportunities.create({
          workspacesPid,
          stagesPid: dto.stagesPid,
          ownersPid: dto.ownersPid,
          name: dto.name,
          amountMinor: String(dto.amountMinor),
          currency: dto.currency,
          status: dto.status ?? 'open',
        }),
      );
    } catch (error) {
      // Backstop for a stage or owner removed between the checks above and
      // the insert; the composite foreign keys still reject it.
      if (postgresErrorCode(error) === FOREIGN_KEY_VIOLATION) {
        throw new UnprocessableEntityException(
          'Stage or owner not found in this workspace',
        );
      }
      throw error;
    }
  }

  // Moves one deal and records the transition in the same transaction.
  //
  // The row lock serialises concurrent moves of the same deal, so each one
  // bumps stage_version exactly once and logs the matching transition. A bulk
  // job updating the same row with `WHERE stage_version = expected` waits for
  // this lock, then sees the new version and skips the row as a conflict.
  async move(
    workspacesPid: string,
    opportunitiesPid: string,
    dto: MoveOpportunityDto,
  ): Promise<Opportunity> {
    return this.dataSource.transaction(async (manager) => {
      const opportunity = await manager.findOne(Opportunity, {
        where: { workspacesPid, opportunitiesPid },
        lock: { mode: 'pessimistic_write' },
      });
      if (!opportunity) {
        throw new NotFoundException('Opportunity not found');
      }
      if (
        dto.expectedStageVersion !== undefined &&
        dto.expectedStageVersion !== opportunity.stageVersion
      ) {
        throw new ConflictException(
          `Opportunity is at stage_version ${opportunity.stageVersion}, expected ${dto.expectedStageVersion}`,
        );
      }
      // Already there: nothing changes and no transition is recorded.
      if (opportunity.stagesPid === dto.toStagesPid) {
        return opportunity;
      }

      const targetExists = await manager.existsBy(Stage, {
        workspacesPid,
        stagesPid: dto.toStagesPid,
        isDeleted: false,
      });
      if (!targetExists) {
        throw new UnprocessableEntityException(
          'Target stage not found in this workspace',
        );
      }

      const fromStagesPid = opportunity.stagesPid;
      opportunity.stagesPid = dto.toStagesPid;
      opportunity.stageVersion += 1;
      const moved = await manager.save(opportunity);
      await manager.insert(StageTransitionsLog, {
        workspacesPid,
        opportunitiesPid,
        fromStagesPid,
        toStagesPid: moved.stagesPid,
        stageVersion: moved.stageVersion,
      });
      return moved;
    });
  }

  // Newest first, using the opp_stage_list index
  // (workspaces_pid, stages_pid, created_at, opportunities_pid). The pid breaks
  // ties between rows created in the same microsecond.
  async listInStage(
    workspacesPid: string,
    stagesPid: string,
    limit: number,
    cursor?: string,
  ): Promise<OpportunityPageResult> {
    const query = this.opportunities
      .createQueryBuilder('o')
      // Full-precision created_at for the cursor (see PageCursor).
      .addSelect('CAST(o.created_at AS text)', 'cursor_created_at')
      .where('o.workspacesPid = :workspacesPid', { workspacesPid })
      .andWhere('o.stagesPid = :stagesPid', { stagesPid })
      .orderBy('o.createdAt', 'DESC')
      .addOrderBy('o.opportunitiesPid', 'DESC')
      // One extra row tells us whether another page exists.
      .limit(limit + 1);
    if (cursor) {
      const after = decodeCursor(cursor);
      query.andWhere(
        '(o.createdAt, o.opportunitiesPid) < (CAST(:createdAt AS timestamptz), CAST(:opportunitiesPid AS uuid))',
        after,
      );
    }

    const { entities, raw } = await query.getRawAndEntities<{
      o_opportunities_pid: string;
      cursor_created_at: string;
    }>();

    const hasMore = entities.length > limit;
    const items = hasMore ? entities.slice(0, limit) : entities;
    const last = items.at(-1);
    const lastRaw = last
      ? raw.find((row) => row.o_opportunities_pid === last.opportunitiesPid)
      : undefined;
    return {
      items,
      nextCursor:
        hasMore && last && lastRaw
          ? encodeCursor({
              createdAt: lastRaw.cursor_created_at,
              opportunitiesPid: last.opportunitiesPid,
            })
          : null,
    };
  }
}
