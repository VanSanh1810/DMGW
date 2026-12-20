import { ConsoleLogger, Injectable } from '@nestjs/common';

@Injectable()
export class JsonLoggerService extends ConsoleLogger {
  private writeLog(level: string, message: unknown, context?: string, extra?: Record<string, unknown>) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      context: context ?? this.context ?? 'App',
      message: typeof message === 'string' ? message : JSON.stringify(message),
      ...extra,
    };
    const line = JSON.stringify(entry) + '\n';
    if (level === 'error') {
      process.stderr.write(line);
    } else {
      process.stdout.write(line);
    }
  }

  override log(message: unknown, context?: string) {
    this.writeLog('info', message, context);
  }

  override warn(message: unknown, context?: string) {
    this.writeLog('warn', message, context);
  }

  override error(message: unknown, stackOrContext?: string, context?: string) {
    const hasStack = Boolean(context);
    this.writeLog('error', message, hasStack ? context : stackOrContext, {
      ...(hasStack && stackOrContext ? { stack: stackOrContext } : {}),
    });
  }

  override debug(message: unknown, context?: string) {
    if (process.env.NODE_ENV !== 'production') {
      this.writeLog('debug', message, context);
    }
  }
}
