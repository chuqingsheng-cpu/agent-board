import { ArgumentsHost, Catch, HttpException, type ExceptionFilter } from '@nestjs/common';
import { TransitionError } from '@ab/shared';
import type { Response } from 'express';
import { ZodError } from 'zod';

const STATUS: Record<TransitionError['code'], number> = {
  not_allowed: 403,
  not_owner: 403,
  conflict: 409,
  not_found: 404,
  invalid: 400,
};

/** 统一错误格式：{ error: code, message }。状态规则的报错和参数校验错误都转成合适的 HTTP 状态码。 */
@Catch(TransitionError, ZodError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(e: TransitionError | ZodError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof ZodError) {
      res.status(400).json({
        error: 'invalid',
        message: e.issues.map((i) => `${i.path.join('.') || '参数'}：${i.message}`).join('；'),
      });
      return;
    }
    res.status(STATUS[e.code]).json({ error: e.code, message: e.message });
  }
}

export class NotFound extends HttpException {
  constructor(message: string, extra: Record<string, unknown> = {}) {
    super({ error: 'not_found', message, ...extra }, 404);
  }
}
