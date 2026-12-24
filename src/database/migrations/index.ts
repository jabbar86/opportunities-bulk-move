import { InitialSchema1798070400000 } from './1798070400000-initial-schema.js';
import { DropWorkspaceBulkPacing1798108107000 } from './1798108107000-drop-workspace-bulk-pacing.js';
import { AddBulkJobsStartedAt1798114219000 } from './1798114219000-add-bulk-jobs-started-at.js';

// Listed explicitly rather than globbed, so the same list works from src/ in
// tests and from dist/ at runtime.
export const migrations = [
  InitialSchema1798070400000,
  DropWorkspaceBulkPacing1798108107000,
  AddBulkJobsStartedAt1798114219000,
];
