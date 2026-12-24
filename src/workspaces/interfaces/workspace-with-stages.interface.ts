import type { Stage } from '../../database/entities/stage.entity.js';
import type { Workspace } from '../../database/entities/workspace.entity.js';

export interface WorkspaceWithStages {
  workspace: Workspace;
  // Ordered by position.
  stages: Stage[];
}
