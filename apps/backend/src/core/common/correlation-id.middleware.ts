import { randomUUID } from 'crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import { type NextFunction, type Request, type Response } from 'express';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedActor {
  userId: string;
  email: string;
}

export interface RequestWithContext extends Request {
  correlationId?: string;
  actor?: AuthenticatedActor;
  idempotencyRecordId?: string;
  idempotencyFinalized?: boolean;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    const headerVal = req.headers['x-correlation-id'];
    const candidate = Array.isArray(headerVal) ? headerVal[0] : headerVal;
    const correlationId = candidate && UUID_REGEX.test(candidate) ? candidate : randomUUID();
    req.correlationId = correlationId;
    res.setHeader('x-correlation-id', correlationId);
    next();
  }
}
