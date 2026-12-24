import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Stage } from '../../database/entities/stage.entity.js';
import { Workspace } from '../../database/entities/workspace.entity.js';
import { DEFAULT_PIPELINE_STAGES } from '../constants/default-pipeline-stages.js';
import type { CreateWorkspaceDto } from '../dto/create-workspace.dto.js';
import type { WorkspaceWithStages } from '../interfaces/workspace-with-stages.interface.js';

@Injectable()
export class WorkspacesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // Creates the workspace and its pipeline together, so a workspace never
  // exists without stages.
  async create(dto: CreateWorkspaceDto): Promise<WorkspaceWithStages> {
    return this.dataSource.transaction(async (manager) => {
      const workspace = await manager.save(
        manager.create(Workspace, { name: dto.name }),
      );
      const stages = await manager.save(
        (dto.stages ?? DEFAULT_PIPELINE_STAGES).map((name, index) =>
          manager.create(Stage, {
            workspacesPid: workspace.workspacesPid,
            name,
            position: index + 1,
          }),
        ),
      );
      return { workspace, stages };
    });
  }

  async findOne(workspacesPid: string): Promise<WorkspaceWithStages> {
    const workspace = await this.dataSource.manager.findOneBy(Workspace, {
      workspacesPid,
      isDeleted: false,
    });
    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }
    const stages = await this.dataSource.manager.find(Stage, {
      where: { workspacesPid, isDeleted: false },
      order: { position: 'ASC' },
    });
    return { workspace, stages };
  }
}
