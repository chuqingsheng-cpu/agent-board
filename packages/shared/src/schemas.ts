import { z } from 'zod';

/** agent 接口的请求体。服务端校验、MCP 工具参数、命令行都用这一份。 */

const text = (max: number) => z.string().trim().min(1).max(max);

export const ProgressBody = z.object({
  message: text(500),
  percent: z.number().int().min(0).max(100).optional(),
});

export const CompleteBody = z.object({
  summary: text(500),
  details: z.string().max(10_000).optional(),
  links: z.array(z.string().max(500)).max(20).optional(),
  tests: z.string().max(2000).optional(),
  /** 建议的后续任务：每条会自动生成一个待审核的提议 */
  followups: z.array(text(200)).max(10).optional(),
  /** 逐条验收结果。子任务必填，每条验收标准一项 */
  acceptanceResults: z
    .array(z.object({ item: text(300), pass: z.boolean(), note: z.string().max(500).optional() }))
    .max(20)
    .optional(),
});

/** agent 在自己领着的任务里拆子任务：要求和验收标准必填。 */
export const SubtaskBody = z.object({
  title: text(200),
  requirements: text(20_000),
  acceptance: z.array(text(300)).min(1).max(20),
  priority: z.enum(['P0', 'P1', 'P2']).optional(),
  labels: z.array(z.string().max(30)).max(10).optional(),
});

export const BlockBody = z.object({
  reason: text(1000),
  need: text(1000),
});

export const CommentBody = z.object({ body: text(5000) });

export const ProposeBody = z
  .object({
    project: z.string().optional(),
    repoUrl: z.string().optional(),
    title: text(200),
    description: z.string().max(20_000).optional(),
    acceptance: z.string().max(5000).optional(),
    priority: z.enum(['P0', 'P1', 'P2']).optional(),
    labels: z.array(z.string().max(30)).max(10).optional(),
    parentId: z.string().uuid().optional(),
    /** 来源任务的 id 或编号 T-0042（MCP 和命令行用这个） */
    parent: z.string().max(60).optional(),
  })
  .refine((b) => b.project || b.repoUrl, { message: '要给 project 或 repoUrl' });

/** agent 提问等你确认（设计稿 confirm-attach-design 第 3、4 节）：一次最多 5 个问题。 */
export const AskBody = z.object({
  intro: z.string().max(5000).optional(),
  questions: z
    .array(
      z.object({
        question: text(2000),
        options: z
          .array(
            z.object({
              label: text(200),
              note: z.string().max(500).optional(),
              recommended: z.boolean().optional(),
            }),
          )
          .max(10)
          .optional(),
        multiple: z.boolean().optional(),
        allowText: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(5),
});

export const AnswerBody = z.object({
  questionId: z.string().min(1),
  answers: z
    .array(
      z.object({
        id: z.string().min(1),
        choices: z.array(z.string().max(200)).max(10).optional(),
        text: z.string().max(5000).optional(),
      }),
    )
    .min(1)
    .max(5),
});

export type ProgressInput = z.infer<typeof ProgressBody>;
export type CompleteInput = z.infer<typeof CompleteBody>;
export type BlockInput = z.infer<typeof BlockBody>;
export type ProposeInput = z.infer<typeof ProposeBody>;
export type SubtaskInput = z.infer<typeof SubtaskBody>;
export type AskInput = z.infer<typeof AskBody>;
export type AnswerInput = z.infer<typeof AnswerBody>;

/** 任务上等你确认的问题（存在任务的 question 字段里，一个任务同时只有一个）。 */
export interface TaskQuestion {
  id: string;
  agentId: string;
  intro: string;
  items: {
    id: string;
    text: string;
    options: { label: string; note?: string; recommended?: boolean }[];
    multiple: boolean;
    allowText: boolean;
  }[];
  status: 'open' | 'answered' | 'cancelled';
  askedAt: string;
  answers?: { id: string; choices: string[]; text: string }[];
  answeredAt?: string;
  seenAt?: string;
}

// ---------- 附件（设计稿 confirm-attach 第 6 节） ----------

/** 单个附件最大 4 MB，一个任务最多 20 个。 */
export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;
export const ATTACHMENTS_PER_TASK = 20;

const TEXT_EXT =
  /\.(md|markdown|txt|log|json|csv|tsv|ya?ml|xml|html?|css|js|mjs|ts|tsx|vue|py|sql|sh|toml|ini)$/i;

/** 能当文本读的附件（Markdown、文本、JSON、CSV、代码…）。 */
export function isTextAttachment(name: string, mime: string): boolean {
  return (
    mime.startsWith('text/') ||
    /^application\/(json|xml|x-yaml|yaml|javascript|sql)/.test(mime) ||
    TEXT_EXT.test(name)
  );
}

/** 附件名：去掉路径和控制字符，最长 200 字。 */
export function cleanAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const s = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s.slice(0, 200);
}

export interface AttachmentDto {
  id: string;
  taskId: string;
  name: string;
  mime: string;
  size: number;
  /** 能当文本读 */
  text: boolean;
  by: { type: 'human' | 'agent'; agentId: string | null };
  createdAt: string;
}
