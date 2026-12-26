import { createInterface } from 'node:readline';
import { hashPassword } from './password';

// 用法：pnpm --filter @ab/server hash-password，输入密码，把输出填到 ADMIN_PASSWORD_HASH
const rl = createInterface({ input: process.stdin, output: process.stderr });
rl.question('管理员密码：', async (pw) => {
  rl.close();
  if (pw.length < 8) {
    console.error('密码至少 8 位');
    process.exit(1);
  }
  console.log(await hashPassword(pw));
});
