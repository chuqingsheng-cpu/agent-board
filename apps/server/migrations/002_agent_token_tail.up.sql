-- 网页上显示令牌末 4 位（ab_live_…e81a），方便认出是哪个令牌。明文令牌不入库。
ALTER TABLE ab_agents ADD COLUMN token_tail text;
