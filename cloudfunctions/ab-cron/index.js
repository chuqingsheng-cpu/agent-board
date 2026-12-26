'use strict';

/**
 * CloudBase 定时触发器事件函数（每 5 分钟：0 *\/5 * * * * *）。
 * 调公告板服务端的定时任务入口：把租约过期的任务放回可领取、清理旧的登录失败记录。
 *
 * 环境变量：
 * - BOARD_URL：公告板地址，例如 https://board.你的域名.com（不带末尾 /）
 * - CRON_SECRET：和 ab-server 的 CRON_SECRET 一样
 */
exports.main = async () => {
  const base = (process.env.BOARD_URL || '').trim().replace(/\/+$/, '');
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!base) throw new Error('缺少环境变量 BOARD_URL');
  if (!secret) throw new Error('缺少环境变量 CRON_SECRET');
  const res = await fetch(`${base}/api/internal/cron`, {
    method: 'POST',
    headers: { 'x-cron-secret': secret },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`定时任务失败（${res.status}）：${text.slice(0, 500)}`);
  return JSON.parse(text);
};
