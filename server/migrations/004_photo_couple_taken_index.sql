-- 相册分页按 taken_at 游标倒序翻页：缺 composite 索引时会回表 + filesort
ALTER TABLE photos ADD INDEX idx_couple_taken (couple_id, taken_at);
