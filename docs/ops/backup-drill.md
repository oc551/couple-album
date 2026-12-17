# 备份恢复演练记录

产物：`npm run ops-drill`（`tools/ops-drill.js`）。每次运行覆盖本文件。

## 2026-12-11T13:13:53.871Z · PASS

| 指标 | 数值 |
| --- | --- |
| MySQL | 127.0.0.1:3307 |
| 源库 / 恢复库 | `couplealbum_drill_src` / `couplealbum_drill_dst` |
| 表数 | 14 |
| 总行数 | 18 |
| db.sql 字节 | 17270 |
| 照片文件数 | 7 |
| 文件哈希比对 | 一致 |
| 行数比对 | 一致 |
| 轮转（daily/weekly） | 7 / 4 |
| export zip 字节 | 13896 |

## 断言明细

- PASS backup.ps1 成功 :: BACKUP_OK <backup>\daily-20261211 dbBytes=17270 photoFiles=7
- PASS db.sql 已生成且非空 :: bytes=17270
- PASS manifest.json 已生成
- PASS 备份照片逐文件哈希一致 :: files=7
- PASS daily 轮转保留 7 份 :: count=7
- PASS weekly 轮转保留 4 份 :: count=4
- PASS restore.ps1 成功 :: RESTORE_OK db=couplealbum_drill_dst tables=14 rows=18 files=7 bytes=10300
- PASS 恢复库表清单一致 :: tables=14
- PASS 全部表行数一致 :: rows=18
- PASS photos 行内容一致 :: count=3
- PASS albums 行内容一致
- PASS 恢复照片逐文件哈希一致 :: files=7
- PASS export.ps1 成功 :: EXPORT_OK path=<tmp>\export\couplealbum-20261211-211353.zip bytes=13896 files=7 entries=8
- PASS export zip 已生成 :: bytes=13896
