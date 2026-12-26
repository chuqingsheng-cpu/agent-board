-- 登录失败计数放数据库：云函数会有多个实例、空闲时缩到 0，放内存锁不住
CREATE TABLE ab_login_attempts (
  key          text PRIMARY KEY,
  failures     int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
