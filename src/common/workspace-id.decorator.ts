import {
  BadRequestException,
  type CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { Workspace } from '../database/entities/workspace.entity.js';

export const WORKSPACE_HEADER = 'X-Workspace-Id';

interface WorkspaceRequest extends Request {
  workspacesPid?: string;
}

// Resolves the tenant for every tenant-scoped endpoint: the X-Workspace-Id
// header must be a UUID (400) naming an existing, non-deleted workspace
// (404). Without the existence check an unknown id would still be harmless —
// every query filters by workspace — but would surface as misleading errors
// such as "Opportunity not found" or an empty list.
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WorkspaceRequest>();
    const value = request.header(WORKSPACE_HEADER);
    if (!value || !isUUID(value)) {
      throw new BadRequestException(
        `${WORKSPACE_HEADER} header must be a UUID`,
      );
    }
    const exists = await this.dataSource.manager.existsBy(Workspace, {
      workspacesPid: value,
      isDeleted: false,
    });
    if (!exists) {
      throw new NotFoundException('Workspace not found');
    }
    request.workspacesPid = value;
    return true;
  }
}

// The workspace resolved by WorkspaceGuard, which must guard the route.
export const WorkspaceId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const { workspacesPid } = context
      .switchToHttp()
      .getRequest<WorkspaceRequest>();
    if (!workspacesPid) {
      throw new Error('@WorkspaceId() used on a route without WorkspaceGuard');
    }
    return workspacesPid;
  },
);
