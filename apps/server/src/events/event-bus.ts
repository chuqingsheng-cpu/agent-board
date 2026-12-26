import { Global, Injectable, Module } from '@nestjs/common';
import { Subject } from 'rxjs';

/** 推给网页的变化通知。网页收到后按 taskId / projectId 重新拉数据。 */
export interface BoardEvent {
  kind: 'task' | 'project' | 'agent';
  type: string;
  taskId?: string;
  /** 人看的编号，例如 T-0042 */
  taskCode?: string;
  taskTitle?: string;
  projectId?: string;
  agentId?: string;
  agentName?: string;
  actorType?: 'human' | 'agent' | 'system';
  message?: string;
  at: string;
}

/** 进程内事件总线。一期云托管只跑 1 个实例，够用；多实例时换成 PostgreSQL LISTEN/NOTIFY。 */
@Injectable()
export class EventBus {
  readonly events$ = new Subject<BoardEvent>();
  emit(e: Omit<BoardEvent, 'at'>) {
    this.events$.next({ ...e, at: new Date().toISOString() });
  }
}

@Global()
@Module({ providers: [EventBus], exports: [EventBus] })
export class EventsModule {}
