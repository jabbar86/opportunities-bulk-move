import { BulkJobItem } from './bulk-job-item.entity.js';
import { BulkJob } from './bulk-job.entity.js';
import { Opportunity } from './opportunity.entity.js';
import { Owner } from './owner.entity.js';
import { StageTransitionsLog } from './stage-transitions-log.entity.js';
import { Stage } from './stage.entity.js';
import { Workspace } from './workspace.entity.js';

// Entities map columns only. Foreign keys are composite (workspaces_pid,
// x_pid) and enforced by the migration, so no TypeORM relations are declared.
export const entities = [
  Workspace,
  Owner,
  Stage,
  Opportunity,
  BulkJob,
  BulkJobItem,
  StageTransitionsLog,
];

export {
  BulkJob,
  BulkJobItem,
  Opportunity,
  Owner,
  Stage,
  StageTransitionsLog,
  Workspace,
};
