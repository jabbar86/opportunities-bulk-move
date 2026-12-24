import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const MAX_LENGTH = 255;

// Reads the client-chosen Idempotency-Key header. Retrying a request with the
// same key returns the original result instead of applying it twice.
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const value = context
      .switchToHttp()
      .getRequest<Request>()
      .header(IDEMPOTENCY_HEADER)
      ?.trim();
    if (!value || value.length > MAX_LENGTH) {
      throw new BadRequestException(
        `${IDEMPOTENCY_HEADER} header is required (1-${MAX_LENGTH} characters)`,
      );
    }
    return value;
  },
);
