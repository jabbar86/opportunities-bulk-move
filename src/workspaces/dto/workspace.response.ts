import { ApiProperty } from '@nestjs/swagger';
import type { Stage } from '../../database/entities/stage.entity.js';
import type { WorkspaceWithStages } from '../interfaces/workspace-with-stages.interface.js';

export class StageResponse {
  @ApiProperty()
  stagesPid: string;

  @ApiProperty({ example: 'New Lead' })
  name: string;

  @ApiProperty({ example: 1, description: 'Order in the pipeline, from 1' })
  position: number;

  static from(stage: Stage): StageResponse {
    return {
      stagesPid: stage.stagesPid,
      name: stage.name,
      position: stage.position,
    };
  }
}

export class WorkspaceResponse {
  @ApiProperty({ description: 'Send as the X-Workspace-Id header' })
  workspacesPid: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ type: [StageResponse] })
  stages: StageResponse[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  static from({ workspace, stages }: WorkspaceWithStages): WorkspaceResponse {
    return {
      workspacesPid: workspace.workspacesPid,
      name: workspace.name,
      stages: stages.map((stage) => StageResponse.from(stage)),
      createdAt: workspace.createdAt,
      updatedAt: workspace.updatedAt,
    };
  }
}
