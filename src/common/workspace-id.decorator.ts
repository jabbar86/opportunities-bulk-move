import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request } from 'express';

export const WORKSPACE_HEADER = 'X-Workspace-Id';

// Reads the tenant from the X-Workspace-Id header. Only the format is checked
// here: every query filters by this workspace, so an unknown id simply matches
// nothing, and the composite foreign keys reject writes that would cross
// workspaces.
export const WorkspaceId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const value = context
      .switchToHttp()
      .getRequest<Request>()
      .header(WORKSPACE_HEADER);
    if (!value || !isUUID(value)) {
      throw new BadRequestException(
        `${WORKSPACE_HEADER} header must be a UUID`,
      );
    }
    return value;
  },
);
