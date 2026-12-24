import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { PageCursor } from '../interfaces/page-cursor.interface.js';

export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(
    JSON.stringify([cursor.createdAt, cursor.opportunitiesPid]),
  ).toString('base64url');
}

export function decodeCursor(value: string): PageCursor {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    );
    if (
      Array.isArray(decoded) &&
      decoded.length === 2 &&
      typeof decoded[0] === 'string' &&
      !Number.isNaN(Date.parse(decoded[0])) &&
      typeof decoded[1] === 'string' &&
      isUUID(decoded[1])
    ) {
      return { createdAt: decoded[0], opportunitiesPid: decoded[1] };
    }
  } catch {
    // Falls through to the error below.
  }
  throw new BadRequestException('cursor is invalid');
}
