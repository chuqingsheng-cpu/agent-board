import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BoardClient,
  BoardError,
  detectRepoUrl,
  projectLine,
  questionText,
  taskFull,
  taskLine,
  withScope,
  type BoardApi,
} from 'agent-board-mcp';

const HELP = `board：AI agents 任务公告板的命令行

用法：board <命令> [参数] [--json]

  projects                          列出令牌能进的项目
  list [--status all|ready,...]     列出任务（默认：可领取的、你手上的、你提议的）
  show <任务>                       看说明、验收标准、进度和人留下的话
  claim <任务>                      领取
  progress <任务> <一句话> [--pct 60]      报进度（同时续约 30 分钟）
  done <任务> --summary <结果> [--details <说明>] [--pr <链接>]... [--tests <结果>] [--followup <标题>]...
       [--pass <验收标准>]... [--fail "<验收标准>|<原因>"]...   子任务要逐条写验收结果
       [--file <生成的文件>]...       先传成任务附件，人在公告板上能下载
  sub <父任务> <标题> --req <要求> --acc <验收标准>... [--priority P0|P1|P2]
                                    在你领着的任务里拆子任务
  block <任务> --reason <卡在哪> --need <需要人做什么>
  release <任务> [--reason <原因>]   放弃，回到可领取
  ask <任务> <问题> [--option <选项>]... [--multiple] [--intro <背景>]
                                    要人拍板时提问（一次一个问题；不给选项就是填空）
  wait <任务> [--wait 25]           等人回答，最多等这么多秒
  attach <任务> <文件>...           把文件挂到任务上当附件（每个最大 4 MB）
  attachment <任务> <附件名或id> [--out <路径>]
                                    读附件：文本直接打印，--out 存到文件
  propose <标题> [--description ..] [--acceptance ..] [--priority P0|P1|P2] [--label ..]... [--parent <任务>]
  comment <任务> <内容>

<任务> 写编号（T-0042）或 id。
项目：默认按当前目录的 git remote 认；可用 --project <名称或id> 或 --repo <地址> 指定。
环境变量：BOARD_URL、BOARD_TOKEN，可选 BOARD_PROJECT（仓库认不出时用）。
加 --json 输出原始 JSON。`;

export interface CliDeps {
  api?: BoardApi;
  env?: Record<string, string | undefined>;
  repoUrl?: string | null;
  out?: (s: string) => void;
  err?: (s: string) => void;
}

const OPTIONS = {
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  status: { type: 'string' },
  project: { type: 'string' },
  repo: { type: 'string' },
  pct: { type: 'string' },
  summary: { type: 'string' },
  details: { type: 'string' },
  pr: { type: 'string', multiple: true },
  link: { type: 'string', multiple: true },
  tests: { type: 'string' },
  followup: { type: 'string', multiple: true },
  reason: { type: 'string' },
  need: { type: 'string' },
  description: { type: 'string' },
  acceptance: { type: 'string' },
  priority: { type: 'string' },
  label: { type: 'string', multiple: true },
  parent: { type: 'string' },
  pass: { type: 'string', multiple: true },
  fail: { type: 'string', multiple: true },
  req: { type: 'string' },
  acc: { type: 'string', multiple: true },
  option: { type: 'string', multiple: true },
  multiple: { type: 'boolean' },
  out: { type: 'string' },
  file: { type: 'string', multiple: true },
  intro: { type: 'string' },
  wait: { type: 'string' },
} as const;

class UsageError extends Error {}

/** 跑一条命令，返回退出码。依赖可注入，方便测试。 */
export async function main(argv: string[], deps: CliDeps = {}): Promise<number> {
  const out = deps.out ?? ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err ?? ((s) => process.stderr.write(`${s}\n`));
  const env = deps.env ?? process.env;

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    err(`${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  const {
    values: v,
    positionals: [cmd, ...args],
  } = parsed;
  if (!cmd || v.help || cmd === 'help') {
    out(HELP);
    return cmd || v.help ? 0 : 2;
  }

  let api = deps.api;
  if (!api) {
    if (!env.BOARD_URL || !env.BOARD_TOKEN) {
      err('要先设置环境变量 BOARD_URL（公告板地址）和 BOARD_TOKEN（网页 Agents 页生成的令牌）');
      return 2;
    }
    api = new BoardClient(env.BOARD_URL, env.BOARD_TOKEN);
  }
  const scopeDefaults = async () => ({
    defaultRepoUrl: deps.repoUrl !== undefined ? deps.repoUrl : await detectRepoUrl(),
    defaultProject: env.BOARD_PROJECT || null,
  });
  const given = { project: v.project, repoUrl: v.repo };
  const need = (i: number, what: string) => {
    const x = args[i];
    if (!x) throw new UsageError(`缺少${what}`);
    return x;
  };
  const flag = (x: string | undefined, name: string) => {
    if (!x) throw new UsageError(`缺少 --${name}`);
    return x;
  };
  const print = (data: unknown, text: string) => out(v.json ? JSON.stringify(data, null, 2) : text);

  try {
    switch (cmd) {
      case 'projects': {
        const r = await api.listProjects();
        print(
          r,
          r.projects.length ? r.projects.map(projectLine).join('\n') : '令牌还没有任何项目权限',
        );
        break;
      }
      case 'list': {
        const [r, me] = await Promise.all([
          withScope(await scopeDefaults(), given, (w) => api.listTasks({ ...w, status: v.status })),
          api.me(),
        ]);
        const head = r.project ? `项目：${r.project.name}` : '全部项目';
        print(
          r,
          r.tasks.length
            ? [head, ...r.tasks.map((t) => taskLine(t, me.id))].join('\n')
            : `${head}\n没有任务`,
        );
        break;
      }
      case 'show': {
        const r = await api.getTask(need(0, '任务编号'));
        print(r, taskFull(r.task, r.project, r.events, r));
        break;
      }
      case 'claim': {
        const r = await api.claim(need(0, '任务编号'));
        print(
          r,
          `已领取 ${r.task.code} ${r.task.title}。记得 board progress 报进度，结束时 board done 或 board block。`,
        );
        break;
      }
      case 'progress': {
        const task = need(0, '任务编号');
        const message = args.slice(1).join(' ') || flag(undefined, '进度内容（写在任务编号后面）');
        const percent = v.pct === undefined ? undefined : Number(v.pct);
        if (
          percent !== undefined &&
          !(Number.isInteger(percent) && percent >= 0 && percent <= 100)
        ) {
          throw new UsageError('--pct 要是 0 到 100 的整数');
        }
        const r = await api.progress(task, { message, percent });
        print(r, `已记录 ${r.task.code} 的进度，租约续到 ${r.task.leaseExpiresAt}`);
        break;
      }
      case 'done': {
        const task = need(0, '任务编号');
        const attached: string[] = [];
        for (const f of v.file ?? []) {
          const a = await api.attach(task, {
            name: basename(f),
            data: new Uint8Array(await readFile(f)),
          });
          attached.push(a.attachment.name);
        }
        const r = await api.complete(task, {
          summary: flag(v.summary, 'summary'),
          details: v.details,
          links: [...(v.pr ?? []), ...(v.link ?? []), ...attached],
          tests: v.tests,
          followups: v.followup,
          acceptanceResults: acceptanceResults(v.pass, v.fail),
        });
        const extra = r.proposed.length
          ? `\n后续任务已建成，可领取：${r.proposed.map((t) => t.code).join('、')}`
          : '';
        print(r, `${r.task.code} 已完成，完成报告已保存${extra}`);
        break;
      }
      case 'block': {
        const r = await api.block(need(0, '任务编号'), {
          reason: flag(v.reason, 'reason'),
          need: flag(v.need, 'need'),
        });
        print(r, `${r.task.code} 已标成受阻，等人处理`);
        break;
      }
      case 'release': {
        const r = await api.release(need(0, '任务编号'), v.reason);
        print(r, `已放弃 ${r.task.code}，回到可领取`);
        break;
      }
      case 'propose': {
        const title = args.join(' ') || flag(undefined, '标题');
        const priority = v.priority as 'P0' | 'P1' | 'P2' | undefined;
        if (priority && !['P0', 'P1', 'P2'].includes(priority))
          throw new UsageError('--priority 只能是 P0、P1、P2');
        const r = await withScope(await scopeDefaults(), given, (w) =>
          api.propose({
            ...w,
            title,
            description: v.description,
            acceptance: v.acceptance,
            priority,
            labels: v.label,
            parent: v.parent,
          }),
        );
        print(r, `已提交提议 ${r.task.code}，等人审核`);
        break;
      }
      case 'sub': {
        const parent = need(0, '父任务编号');
        const title =
          args.slice(1).join(' ') || flag(undefined, '子任务标题（写在父任务编号后面）');
        const acceptance = v.acc ?? [];
        if (!acceptance.length) throw new UsageError('至少写一条 --acc 验收标准');
        const priority = v.priority as 'P0' | 'P1' | 'P2' | undefined;
        if (priority && !['P0', 'P1', 'P2'].includes(priority))
          throw new UsageError('--priority 只能是 P0、P1、P2');
        const r = await api.createSubtask(parent, {
          title,
          requirements: flag(v.req, 'req'),
          acceptance,
          priority,
        });
        print(
          r,
          r.mode === 'auto'
            ? `${r.task.code} 已创建，已归你，状态进行中`
            : `${r.task.code} 已创建，等人分配`,
        );
        break;
      }
      case 'ask': {
        const task = need(0, '任务编号');
        const question = args.slice(1).join(' ') || flag(undefined, '问题（写在任务编号后面）');
        const r = await api.ask(task, {
          intro: v.intro,
          questions: [
            {
              question,
              options: (v.option ?? []).map((label) => ({ label })),
              multiple: v.multiple,
              allowText: true,
            },
          ],
        });
        print(r, `已在 ${r.task.code} 上提问，等人确认。用 board wait ${r.task.code} 等回复`);
        break;
      }
      case 'wait': {
        const task = need(0, '任务编号');
        const sec = v.wait === undefined ? 25 : Number(v.wait);
        if (!Number.isFinite(sec) || sec < 0) throw new UsageError('--wait 要写秒数');
        const r = await api.waitAnswer(task, Math.min(25, sec));
        print(
          r,
          r.status === 'answered' && r.question
            ? questionText(r.question)
            : r.status === 'open'
              ? '还没回复'
              : r.status === 'cancelled'
                ? '问题已作废'
                : '这个任务上没有问题',
        );
        return r.status === 'answered' ? 0 : 3;
      }
      case 'attach': {
        const task = need(0, '任务编号');
        const files = args.slice(1);
        if (!files.length) throw new UsageError('要给文件路径');
        const done = [];
        for (const f of files) {
          const r = await api.attach(task, {
            name: basename(f),
            data: new Uint8Array(await readFile(f)),
          });
          done.push(r.attachment);
        }
        print(done, done.map((a) => `已挂上 ${a.name}`).join('\n'));
        break;
      }
      case 'attachment': {
        const task = need(0, '任务编号');
        const att = need(1, '附件名或 id');
        if (v.out) {
          if (!api.downloadAttachment) throw new UsageError('这个连接不能下载附件');
          const data = await api.downloadAttachment(task, att);
          await writeFile(v.out, data);
          print({ saved: v.out, size: data.length }, `已存到 ${v.out}`);
          break;
        }
        const r = await api.readAttachment(task, att);
        print(r, r.text ?? `不是文本，用 --out <路径> 存下来（下载地址 ${r.url}）`);
        break;
      }
      case 'comment': {
        const task = need(0, '任务编号');
        const r = await api.comment(task, args.slice(1).join(' ') || flag(undefined, '留言内容'));
        print(r, '已留言');
        break;
      }
      default:
        throw new UsageError(`没有这个命令：${cmd}`);
    }
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err(`${e.message}\n\n${HELP}`);
      return 2;
    }
    if (e instanceof BoardError) {
      const projects = e.projects?.length
        ? `\n能进的项目：\n${e.projects.map(projectLine).join('\n')}\n用 --project 指定`
        : '';
      err(`出错了：${e.message}${projects}`);
      return 1;
    }
    throw e;
  }
}

/** --pass 条目 / --fail "条目|原因" 变成逐条验收结果；都没写时返回 undefined。 */
function acceptanceResults(pass: string[] = [], fail: string[] = []) {
  const list = [
    ...pass.map((item) => ({ item, pass: true })),
    ...fail.map((x) => {
      const [item, ...why] = x.split('|');
      return { item: item.trim(), pass: false, note: why.join('|').trim() || undefined };
    }),
  ];
  return list.length ? list : undefined;
}
