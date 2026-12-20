import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { type Response } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

@Injectable()
export class TransformInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((payload: unknown) => {
        if (res.statusCode === 204 || payload === undefined || payload instanceof StreamableFile) {
          return payload;
        }
        if (
          typeof payload === 'object' &&
          payload !== null &&
          'data' in payload &&
          Object.keys(payload).every((k) => k === 'data' || k === 'meta')
        ) {
          return payload;
        }
        return { data: payload };
      }),
    );
  }
}
