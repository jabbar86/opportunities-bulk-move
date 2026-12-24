import { InitialSchema1798070400000 } from './1798070400000-initial-schema.js';
import { DropWorkspaceBulkPacing1798108107000 } from './1798108107000-drop-workspace-bulk-pacing.js';

// Listed explicitly rather than globbed, so the same list works from src/ in
// tests and from dist/ at runtime.
export const migrations = [
  InitialSchema1798070400000,
  DropWorkspaceBulkPacing1798108107000,
];
