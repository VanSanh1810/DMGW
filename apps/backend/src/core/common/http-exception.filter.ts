import { randomUUID } from 'crypto';
import { type ApiErrorResponse, ErrorCode } from '@dmgw/shared';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { type Response } from 'express';
import { AppError } from './app-error';
import { type RequestWithContext } from './correlation-id.middleware';
import { JsonLoggerService } from './json-logger.service';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: JsonLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithContext>();
    const res = ctx.getResponse<Response>();

    const correlationId = req.correlationId ?? randomUUID();
    const timestamp = new Date().toISOString();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = ErrorCode.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      if (typeof resp === 'object' && resp !== null) {
        const obj = resp as Record<string, unknown>;
        message =
          typeof obj.message === 'string'
            ? obj.message
            : Array.isArray(obj.message)
              ? obj.message.join('; ')
              : exception.message;
        if (typeof obj.code === 'string' && obj.code in ErrorCode) {
          code = obj.code as ErrorCode;
        } else {
          code = this.mapStatusToErrorCode(status);
        }
        if (typeof obj.details === 'object' && obj.details !== null) {
          details = obj.details as Record<string, unknown>;
        }
      } else {
        message = String(resp);
        code = this.mapStatusToErrorCode(status);
      }
    } else if (exception instanceof Error) {
      // Log stacktrace to stdout/stderr only (never store stacktraces in PostgreSQL per HLD-5C)
      this.logger.error(
        JSON.stringify({
          correlationId,
          path: req.url,
          method: req.method,
          error: exception.message,
        }),
        exception.stack,
        'HttpExceptionFilter',
      );
    }

    const body: ApiErrorResponse = {
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        correlationId,
        timestamp,
      },
    };

    res.setHeader('x-correlation-id', correlationId);
    res.status(status).json(body);
  }

  private mapStatusToErrorCode(status: number): ErrorCode {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return ErrorCode.VALIDATION_ERROR;
      case HttpStatus.UNAUTHORIZED:
        return ErrorCode.UNAUTHORIZED;
      case HttpStatus.FORBIDDEN:
        return ErrorCode.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return ErrorCode.RESOURCE_NOT_FOUND;
      case HttpStatus.CONFLICT:
        return ErrorCode.INVALID_STATE_TRANSITION;
      default:
        return ErrorCode.INTERNAL_SERVER_ERROR;
    }
  }
}
