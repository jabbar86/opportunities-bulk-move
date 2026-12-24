import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { MoreThan, Repository } from 'typeorm';
import { Owner } from '../../database/entities/owner.entity.js';
import {
  postgresErrorCode,
  UNIQUE_VIOLATION,
} from '../../database/postgres.js';
import type { CreateOwnerDto } from '../dto/create-owner.dto.js';
import type { OwnerPageResult } from '../interfaces/owner-page.interface.js';

@Injectable()
export class OwnersService {
  constructor(
    @InjectRepository(Owner) private readonly owners: Repository<Owner>,
  ) {}

  async create(workspacesPid: string, dto: CreateOwnerDto): Promise<Owner> {
    try {
      return await this.owners.save(
        this.owners.create({
          workspacesPid,
          name: dto.name,
          // Stored lowercased so the (workspaces_pid, email) unique key is
          // case-insensitive.
          email: dto.email.toLowerCase(),
        }),
      );
    } catch (error) {
      if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
        throw new ConflictException(
          'An owner with this email already exists in this workspace',
        );
      }
      throw error;
    }
  }

  async findOne(workspacesPid: string, ownersPid: string): Promise<Owner> {
    const owner = await this.owners.findOneBy({
      workspacesPid,
      ownersPid,
      isDeleted: false,
    });
    if (!owner) {
      throw new NotFoundException('Owner not found');
    }
    return owner;
  }

  // Oldest first. owners_pid is a UUIDv7, so it sorts by creation time and is
  // its own cursor; the owners_tenant_key index (workspaces_pid, owners_pid)
  // serves the query.
  async list(
    workspacesPid: string,
    limit: number,
    cursor?: string,
  ): Promise<OwnerPageResult> {
    if (cursor !== undefined && !isUUID(cursor)) {
      throw new BadRequestException('cursor is invalid');
    }
    const owners = await this.owners.find({
      where: {
        workspacesPid,
        isDeleted: false,
        ...(cursor ? { ownersPid: MoreThan(cursor) } : {}),
      },
      order: { ownersPid: 'ASC' },
      // One extra row tells us whether another page exists.
      take: limit + 1,
    });

    const hasMore = owners.length > limit;
    const items = hasMore ? owners.slice(0, limit) : owners;
    return {
      items,
      nextCursor: hasMore ? (items.at(-1)?.ownersPid ?? null) : null,
    };
  }
}
