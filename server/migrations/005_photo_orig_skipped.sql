-- orig_status 支持 skipped（关闭原图补传时落库）
ALTER TABLE photos MODIFY COLUMN orig_status ENUM('pending','uploading','done','failed','skipped') NOT NULL DEFAULT 'pending';
