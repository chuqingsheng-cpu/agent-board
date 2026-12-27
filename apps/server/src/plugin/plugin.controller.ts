import { Controller, Get, Header, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { INSTALL_TOOLS, installGuide, installIndex, type InstallTool } from './install';
import { pluginFiles, PLUGIN_VERSION, SKILLS } from './plugin.files';
import { zip } from './zip';

/** 公告板自己的地址：优先用 PUBLIC_URL；否则按请求的域名，本机以外一律当 https（网关只走 https）。 */
export function publicBase(req: Request): string {
  const fixed = process.env.PUBLIC_URL?.replace(/\/+$/, '');
  if (fixed) return fixed;
  const host = req.get('host') ?? 'localhost';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return `${local ? req.protocol : 'https'}://${host}`;
}

/** 插件下载：包里只有公告板地址，没有密钥，所以不用登录。 */
@Controller('api/plugin')
export class PluginController {
  @Get('agent-board.zip')
  @Header('Content-Type', 'application/zip')
  @Header('Content-Disposition', 'attachment; filename="agent-board-plugin.zip"')
  @Header('Cache-Control', 'no-cache')
  download(@Req() req: Request, @Res() res: Response) {
    res.set('X-Plugin-Version', PLUGIN_VERSION).send(zip(pluginFiles(publicBase(req))));
  }

  /** 单个 skill，给对话安装时 agent 用 curl 下载。 */
  @Get('skills/:name/SKILL.md')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  skill(@Param('name') name: string) {
    const text = SKILLS[name];
    if (!text) throw new NotFoundException('没有这个 skill');
    return text;
  }
}

/** 对话安装的说明，给 agent 用 curl 读：不用登录，里面没有令牌。 */
@Controller('api/install')
export class InstallController {
  @Get()
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  guide(@Req() req: Request, @Query('tool') tool?: string) {
    const base = publicBase(req);
    return (INSTALL_TOOLS as readonly string[]).includes(tool ?? '')
      ? installGuide(tool as InstallTool, base)
      : installIndex(base);
  }
}
