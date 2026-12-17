const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { createPool, migrate } = require('../server/src/db.js');

const dsn = process.env.MYSQL_TEST_DSN;
const repo = path.join(__dirname, '..');
const docPath = path.join(repo, 'docs', 'ops', 'backup-drill.md');
const results = [];

function report(ok, name, detail) {
  results.push({ ok: ok, name: name, detail: detail || '' });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : ''));
}

function parseDsn(s) {
  const u = new URL(s);
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '');
  return {
    host: host,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password || ''),
    database: decodeURIComponent(u.pathname.slice(1))
  };
}

function mysqlBinDir() {
  if (process.env.MYSQL_BIN) return process.env.MYSQL_BIN;
  const probe = spawnSync('where.exe', ['mysqldump'], { encoding: 'utf8' });
  const hit = probe.status === 0 ? String(probe.stdout || '').split(/\r?\n/).filter(Boolean)[0] : '';
  return hit ? path.dirname(hit.trim()) : '';
}

function runPs(script, args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'ops', script)].concat(args), { encoding: 'utf8' });
  return { status: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

function hashTree(dir) {
  const map = {};
  const walk = (d, prefix) => {
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const abs = path.join(d, e.name);
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) walk(abs, rel);
      else map[rel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    });
  };
  if (fs.existsSync(dir)) walk(dir, '');
  return map;
}

function sameMap(a, b) {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.join('|') !== kb.join('|')) return false;
  return ka.every((k) => a[k] === b[k]);
}

function dayStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}

function readManifest(dir) {
  const raw = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function seedBackup(dir, stamp) {
  fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
  const sql = Buffer.from('-- seed dump ' + stamp + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'db.sql'), sql);
  const manifest = {
    version: 2,
    createdAt: new Date().toISOString(),
    database: 'seed',
    dbBytes: sql.length,
    dbSha256: crypto.createHash('sha256').update(sql).digest('hex'),
    dumpCompleted: true,
    photoFiles: 0,
    photoBytes: 0
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
}

function copyBackup(src, dst, mutate) {
  fs.mkdirSync(dst, { recursive: true });
  fs.copyFileSync(path.join(src, 'db.sql'), path.join(dst, 'db.sql'));
  fs.cpSync(path.join(src, 'photos'), path.join(dst, 'photos'), { recursive: true });
  const m = readManifest(src);
  if (mutate) mutate(m);
  fs.writeFileSync(path.join(dst, 'manifest.json'), JSON.stringify(m), 'utf8');
}

function writeDoc(summary, ok) {
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  const lines = [];
  lines.push('# 备份恢复演练记录');
  lines.push('');
  lines.push('产物：`npm run ops-drill`（`tools/ops-drill.js`）。每次运行覆盖本文件。');
  lines.push('');
  lines.push('## ' + summary.at + ' · ' + (ok ? 'PASS' : 'FAIL'));
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| --- | --- |');
  lines.push('| MySQL | ' + summary.dsnHost + ' |');
  lines.push('| 源库 / 恢复库 | `' + summary.srcDb + '` / `' + summary.dstDb + '` |');
  lines.push('| 表数 | ' + summary.tables + ' |');
  lines.push('| 总行数 | ' + summary.rows + ' |');
  lines.push('| db.sql 字节 | ' + summary.dbBytes + ' |');
  lines.push('| 照片文件数 | ' + summary.files + ' |');
  lines.push('| 文件哈希比对 | ' + (summary.filesMatch ? '一致' : '不一致') + ' |');
  lines.push('| 行数比对 | ' + (summary.rowsMatch ? '一致' : '不一致') + ' |');
  lines.push('| 轮转（daily/weekly） | ' + summary.dailyDirs + ' / ' + summary.weeklyDirs + ' |');
  lines.push('| export zip 字节 | ' + summary.zipBytes + ' |');
  lines.push('');
  lines.push('## 断言明细');
  lines.push('');
  results.forEach((r) => lines.push('- ' + (r.ok ? 'PASS' : 'FAIL') + ' ' + r.name + (r.detail ? ' :: ' + r.detail : '')));
  lines.push('');
  fs.writeFileSync(docPath, lines.join('\n'), 'utf8');
}

async function main() {
  if (!dsn) {
    console.log('OPS-DRILL-SKIP 未提供 MYSQL_TEST_DSN（先启动 3307 便携实例并设置 DSN；默认 3306）');
    process.exit(0);
  }
  const cfg = parseDsn(dsn);
  const srcDb = 'couplealbum_drill_src';
  const dstDb = 'couplealbum_drill_dst';
  const extraDbs = [srcDb, dstDb, dstDb + '_bad', dstDb + '_rows'];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-ops-drill-'));
  const storageRoot = path.join(tmp, 'storage');
  const backupRoot = path.join(tmp, 'backup');
  const targetRoot = path.join(tmp, 'target');
  const binDir = mysqlBinDir();
  const baseDb = { host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password };
  const admin = createPool({ db: baseDb });

  try {
    for (const db of extraDbs) await admin.query('DROP DATABASE IF EXISTS ' + db);
    await admin.query('CREATE DATABASE ' + srcDb + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await admin.query('CREATE DATABASE ' + dstDb + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    const src = createPool({ db: Object.assign({ database: srcDb }, baseDb) });
    try {
      await migrate(src, path.join(repo, 'server', 'migrations'));
      const t = Date.now();
      await src.query('INSERT INTO users (id, openid, nickname, created_at) VALUES (?,?,?,?),(?,?,?,?)', ['u1', 'openid-1', 'A', t, 'u2', 'openid-2', 'B', t]);
      await src.query('INSERT INTO couples (id, invite_code, member_a, member_b, together_since, status, bound_at, created_at) VALUES (?,?,?,?,?,?,?,?)', ['c1', 'DRILL01', 'u1', 'u2', '2022-02-22', 'active', t, t]);
      await src.query('INSERT INTO sessions (token_hash, user_id, expires_at, device_label) VALUES (?,?,?,?)', ['a'.repeat(64), 'u1', t + 86400000, 'drill']);
      await src.query('INSERT INTO albums (id, couple_id, title, cover_id, sort, on_rope, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', ['al1', 'c1', '演练相册', 'p1', 0.5, 1, t, t]);
      const photoSql = 'INSERT INTO photos (id, couple_id, album_id, uploader_id, caption, taken_at, orig_path, comp_path, thumb_path, orig_status, width, height, tags, note, created_at, updated_at, media, duration) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      await src.query(photoSql, ['p1', 'c1', 'al1', 'u1', '图片', t, 'orig/p1.orig', 'comp/p1.jpg', 'thumb/p1.jpg', 'done', 1920, 1080, JSON.stringify(['x']), '', t, t, 'image', 0]);
      await src.query(photoSql, ['p2', 'c1', 'al1', 'u2', 'GIF', t - 1000, '', 'comp/p2.gif', 'thumb/p2.jpg', 'pending', 320, 240, JSON.stringify([]), '', t, t, 'gif', 0]);
      await src.query(photoSql, ['p3', 'c1', 'al1', 'u1', '视频', t - 2000, '', 'comp/p3.mp4', 'thumb/p3.jpg', 'pending', 1280, 720, JSON.stringify(['v']), '', t, t, 'video', 12]);
      await src.query('INSERT INTO likes (photo_id, user_id, created_at) VALUES (?,?,?)', ['p1', 'u2', t]);
      await src.query('INSERT INTO comments (id, couple_id, photo_id, user_id, body, created_at) VALUES (?,?,?,?,?,?)', ['cm1', 'c1', 'p1', 'u2', '好看', t]);
      await src.query('INSERT INTO anniversaries (id, couple_id, title, date, repeat_yearly, created_at) VALUES (?,?,?,?,?,?)', ['an1', 'c1', '纪念日', '2022-02-22', 1, t]);
      await src.query('INSERT INTO wishes (id, couple_id, title, note, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', ['w1', 'c1', '旅行', '', 'wish', 'u1', t, t]);
      await src.query('INSERT INTO checkins (id, couple_id, user_id, date, created_at) VALUES (?,?,?,?,?)', ['ck1', 'c1', 'u1', '2026-11-17', t]);
      await src.query('INSERT INTO changes (couple_id, entity, entity_id, op, payload, created_at) VALUES (?,?,?,?,?,?)', ['c1', 'photo', 'p1', 'upsert', JSON.stringify({ id: 'p1' }), t]);
      await src.query('INSERT INTO upload_sessions (id, photo_id, user_id, offset, total, status, updated_at) VALUES (?,?,?,?,?,?,?)', ['us1', 'p1', 'u1', 0, 1024, 'open', t]);

      const compFiles = ['comp/p1.jpg', 'comp/p2.gif', 'comp/p3.mp4'];
      const thumbFiles = ['thumb/p1.jpg', 'thumb/p2.jpg', 'thumb/p3.jpg'];
      const origFiles = ['orig/p1.orig'];
      ['comp', 'thumb', 'orig'].forEach((kind) => {
        fs.mkdirSync(path.join(storageRoot, 'photos', kind), { recursive: true });
      });
      compFiles.forEach((rel) => fs.writeFileSync(path.join(storageRoot, 'photos', rel), crypto.randomBytes(2048)));
      thumbFiles.forEach((rel, i) => fs.writeFileSync(path.join(storageRoot, 'photos', rel), Buffer.from('thumb-' + i + '-' + rel)));
      origFiles.forEach((rel) => fs.writeFileSync(path.join(storageRoot, 'photos', rel), crypto.randomBytes(4096)));

      fs.mkdirSync(backupRoot, { recursive: true });
      ['20200101', '20200102', '20200103', '20200104', '20200105', '20200106', '20200107', '20200108'].forEach((d) => seedBackup(path.join(backupRoot, 'daily-' + d), d));
      ['20200101', '20200108', '20200115', '20200122', '20200129'].forEach((d) => seedBackup(path.join(backupRoot, 'weekly-' + d), d));
      fs.mkdirSync(path.join(backupRoot, 'daily-20991231'));
      fs.writeFileSync(path.join(backupRoot, 'daily-20991231', 'db.sql'), 'incomplete');

      const backupArgs = ['-BackupRoot', backupRoot, '-StorageRoot', storageRoot, '-DbName', srcDb, '-DbHost', cfg.host, '-DbPort', String(cfg.port), '-DbUser', cfg.user, '-DbPass', cfg.password];
      if (binDir) backupArgs.push('-MysqlBinDir', binDir);
      const bk = runPs('backup.ps1', backupArgs);
      const bkHit = String(bk.out || '').split(/\r?\n/).filter((l) => l.indexOf('BACKUP_OK') === 0).pop();
      const bkLine = (bkHit || 'BACKUP_MISSING ' + String(bk.out || '').slice(-200)).replace(backupRoot, '<backup>');
      report(bk.status === 0 && !!bkHit, 'backup.ps1 成功', bkLine);

      const dailyDir = path.join(backupRoot, 'daily-' + dayStamp());
      const sqlPath = path.join(dailyDir, 'db.sql');
      const dbBytes = fs.existsSync(sqlPath) ? fs.statSync(sqlPath).size : 0;
      report(dbBytes > 0, 'db.sql 已生成且非空', 'bytes=' + dbBytes);
      let manifest = null;
      try { manifest = readManifest(dailyDir); } catch (e) { manifest = null; }
      report(!!manifest && fs.existsSync(path.join(dailyDir, 'manifest.json')), 'manifest.json 已生成且可解析');

      const sourceHashes = hashTree(path.join(storageRoot, 'photos'));
      const photoCount = Object.keys(sourceHashes).length;
      const backupHashes = hashTree(path.join(dailyDir, 'photos'));
      const filesMatch = sameMap(sourceHashes, backupHashes);
      report(filesMatch, '备份照片逐文件哈希一致', 'files=' + photoCount);

      const dbSha = dbBytes > 0 ? crypto.createHash('sha256').update(fs.readFileSync(sqlPath)).digest('hex') : '';
      report(!!manifest && Number(manifest.dbBytes) === dbBytes && Number(manifest.photoFiles) === photoCount && manifest.dbSha256 === dbSha,
        'manifest 校验字段与备份内容一致', manifest ? ('dbBytes=' + manifest.dbBytes + ' photoFiles=' + manifest.photoFiles) : 'manifest missing');
      const rowKeys = manifest && manifest.tableRows ? Object.keys(manifest.tableRows) : [];
      const rowSum = rowKeys.reduce((acc, k) => acc + Number(manifest.tableRows[k]), 0);
      report(!!manifest && rowKeys.length > 0 && rowSum === Number(manifest.totalRows),
        'manifest 记录表行数统计', 'tables=' + rowKeys.length + ' totalRows=' + (manifest ? manifest.totalRows : ''));

      const tmpLeft = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot).filter((n) => n.indexOf('.tmp-') === 0) : [];
      report(tmpLeft.length === 0, 'backup 无临时目录残留', 'leftover=' + tmpLeft.length);

      const dailyNames = fs.readdirSync(backupRoot).filter((n) => n.indexOf('daily-') === 0);
      const weeklyNames = fs.readdirSync(backupRoot).filter((n) => n.indexOf('weekly-') === 0);
      const dailyAllValid = dailyNames.every((n) => fs.existsSync(path.join(backupRoot, n, 'manifest.json')));
      const weeklyAllValid = weeklyNames.every((n) => fs.existsSync(path.join(backupRoot, n, 'manifest.json')));
      const dailyDirs = dailyNames.length;
      const weeklyDirs = weeklyNames.length;
      report(dailyDirs === 7 && dailyAllValid && !fs.existsSync(path.join(backupRoot, 'daily-20991231')),
        'daily 轮转只保留完整备份并清理残留', 'count=' + dailyDirs);
      report(weeklyDirs === 4 && weeklyAllValid, 'weekly 轮转保留 4 份完整备份', 'count=' + weeklyDirs);

      const bk2 = runPs('backup.ps1', backupArgs);
      const dbShaAfterRerun = fs.existsSync(sqlPath) ? crypto.createHash('sha256').update(fs.readFileSync(sqlPath)).digest('hex') : '';
      report(bk2.status === 0 && /BACKUP_OK/.test(bk2.out) && /reused=true/.test(bk2.out) && dbShaAfterRerun === dbSha,
        '同日重跑复用已有备份且不截断', 'shaMatch=' + (dbShaAfterRerun === dbSha));

      const failRoot = path.join(tmp, 'backup-fail');
      fs.mkdirSync(failRoot, { recursive: true });
      const failArgs = ['-BackupRoot', failRoot, '-StorageRoot', storageRoot, '-DbName', srcDb, '-DbHost', cfg.host, '-DbPort', '1', '-DbUser', cfg.user, '-DbPass', cfg.password];
      if (binDir) failArgs.push('-MysqlBinDir', binDir);
      const bkFail = runPs('backup.ps1', failArgs);
      const failLeft = fs.existsSync(failRoot) ? fs.readdirSync(failRoot) : [];
      report(bkFail.status !== 0 && failLeft.length === 0 && !/BACKUP_OK/.test(bkFail.out),
        'backup 失败不残留临时目录/最终目录', 'entries=' + failLeft.length);

      const common = ['-DbHost', cfg.host, '-DbPort', String(cfg.port), '-DbUser', cfg.user, '-DbPass', cfg.password];
      const binArgs = binDir ? ['-MysqlBinDir', binDir] : [];

      const rsNoForce = runPs('restore.ps1', ['-BackupDir', dailyDir, '-TargetRoot', targetRoot, '-DbName', dstDb].concat(common, binArgs));
      report(rsNoForce.status !== 0 && /RESTORE_ABORT/.test(rsNoForce.out) && !/RESTORE_OK/.test(rsNoForce.out),
        'restore 命中已存在目标库未加 -Force 被拒绝', (String(rsNoForce.out).split(/\r?\n/).filter((l) => l.indexOf('RESTORE_ABORT') === 0)[0] || '').slice(-160));

      const rs = runPs('restore.ps1', ['-BackupDir', dailyDir, '-TargetRoot', targetRoot, '-DbName', dstDb, '-Force'].concat(common, binArgs));
      const restoreLine = String(rs.out || '').split(/\r?\n/).filter((l) => l.indexOf('RESTORE_OK') === 0).pop() || '';
      report(rs.status === 0 && !!restoreLine, 'restore.ps1 成功', restoreLine);

      const badBackup = path.join(tmp, 'bad-backup');
      copyBackup(dailyDir, badBackup, (m) => { m.dbBytes = Number(m.dbBytes) + 1; });
      const rsBad = runPs('restore.ps1', ['-BackupDir', badBackup, '-TargetRoot', path.join(tmp, 'target-bad'), '-DbName', dstDb + '_bad', '-Force'].concat(common, binArgs));
      report(rsBad.status !== 0 && !/RESTORE_OK/.test(rsBad.out), 'restore 拒绝 manifest 校验失败的备份');

      const rowBackup = path.join(tmp, 'row-backup');
      copyBackup(dailyDir, rowBackup, (m) => {
        if (m.tableRows) {
          const first = Object.keys(m.tableRows)[0];
          if (first) {
            m.tableRows[first] = Number(m.tableRows[first]) + 1;
            m.totalRows = Number(m.totalRows) + 1;
          }
        }
      });
      const rsRows = runPs('restore.ps1', ['-BackupDir', rowBackup, '-TargetRoot', path.join(tmp, 'target-rows'), '-DbName', dstDb + '_rows', '-Force'].concat(common, binArgs));
      report(rsRows.status !== 0 && !/RESTORE_OK/.test(rsRows.out) && /row count mismatch/.test(rsRows.out),
        'restore 行数与 manifest 不符时报错不输出 RESTORE_OK');

      const dst = createPool({ db: Object.assign({ database: dstDb }, baseDb) });
      try {
        const [srcTables] = await src.query('SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME', [srcDb]);
        const [dstTables] = await dst.query('SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME', [dstDb]);
        const srcNames = srcTables.map((r) => r.t);
        const dstNames = dstTables.map((r) => r.t);
        report(srcNames.join(',') === dstNames.join(','), '恢复库表清单一致', 'tables=' + srcNames.length);

        let rows = 0;
        let rowsMatch = srcNames.length === dstNames.length;
        for (const name of srcNames) {
          const [a] = await src.query('SELECT COUNT(*) AS c FROM `' + name + '`');
          const [b] = await dst.query('SELECT COUNT(*) AS c FROM `' + name + '`');
          rows += Number(a[0].c);
          if (Number(a[0].c) !== Number(b[0].c)) {
            rowsMatch = false;
            report(false, '表行数一致 ' + name, a[0].c + ' vs ' + b[0].c);
          }
        }
        report(rowsMatch, '全部表行数一致', 'rows=' + rows);

        const [srcPhotos] = await src.query('SELECT * FROM photos ORDER BY id');
        const [dstPhotos] = await dst.query('SELECT * FROM photos ORDER BY id');
        const photosMatch = JSON.stringify(srcPhotos) === JSON.stringify(dstPhotos);
        report(photosMatch, 'photos 行内容一致', 'count=' + srcPhotos.length);

        const [srcAlbums] = await src.query('SELECT * FROM albums ORDER BY id');
        const [dstAlbums] = await dst.query('SELECT * FROM albums ORDER BY id');
        report(JSON.stringify(srcAlbums) === JSON.stringify(dstAlbums), 'albums 行内容一致');

        const targetHashes = hashTree(path.join(targetRoot, 'photos'));
        const targetMatch = sameMap(sourceHashes, targetHashes);
        report(targetMatch, '恢复照片逐文件哈希一致', 'files=' + Object.keys(targetHashes).length);

        const exportDir = path.join(tmp, 'export');
        const exArgs = ['-StorageRoot', storageRoot, '-OutputDir', exportDir, '-DbName', srcDb].concat(common, binArgs);
        const ex = runPs('export.ps1', exArgs);
        const exHit = String(ex.out || '').split(/\r?\n/).filter((l) => l.indexOf('EXPORT_OK') === 0).pop();
        const exLine = (exHit || 'EXPORT_MISSING ' + String(ex.out || '').slice(-200)).replace(tmp, '<tmp>');
        report(ex.status === 0 && !!exHit, 'export.ps1 成功', exLine);
        const exportNames = fs.existsSync(exportDir) ? fs.readdirSync(exportDir) : [];
        const zips = exportNames.filter((n) => n.endsWith('.zip') && !n.startsWith('.partial-'));
        const leftovers = exportNames.filter((n) => !zips.includes(n));
        const zipBytes = zips.length ? fs.statSync(path.join(exportDir, zips[0])).size : 0;
        report(zips.length === 1 && zipBytes > 0 && leftovers.length === 0, 'export zip 已生成且无临时残留', 'bytes=' + zipBytes + ' leftovers=' + leftovers.length);

        const allFiles = photoCount;
        const ok = results.every((r) => r.ok);
        writeDoc({
          at: new Date().toISOString(),
          dsnHost: cfg.host + ':' + cfg.port,
          srcDb: srcDb,
          dstDb: dstDb,
          tables: srcNames.length,
          rows: rows,
          dbBytes: dbBytes,
          files: allFiles,
          filesMatch: filesMatch && targetMatch,
          rowsMatch: rowsMatch,
          dailyDirs: dailyDirs,
          weeklyDirs: weeklyDirs,
          zipBytes: zipBytes
        }, ok);
        console.log((ok ? 'OPS-DRILL_PASS' : 'OPS-DRILL_FAIL') + ' tables=' + srcNames.length + ' rows=' + rows + ' files=' + allFiles + ' dbBytes=' + dbBytes);
        process.exitCode = ok ? 0 : 1;
      } finally {
        await dst.end();
      }
    } finally {
      await src.end();
    }
  } finally {
    for (const db of extraDbs) {
      try { await admin.query('DROP DATABASE IF EXISTS ' + db); } catch (e) {}
    }
    await admin.end();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('OPS-DRILL_ERROR ' + (e && e.message));
  process.exit(1);
});
