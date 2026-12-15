// 通用匯入與匯入批次的 API。外勤筋斗雲的匯入路由（/leaves/import、/overtime/import、/attendance/import）不在這裡，也不受影響。
import { ImportError } from './importCommon.js';
import { KINDS, runGenericImport, buildGenericTemplate } from './genericImport.js';
import { listBatches, getBatch, revertBatch } from './importBatches.js';

export function registerImportRoutes(api, { pool, requireRole, staffRoles, salaryRoles, companyWide, upload, deps }) {
  const fail = (res, error, fallback) => {
    if (error instanceof ImportError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const json = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { throw new ImportError(400, '匯入設定的格式不正確'); } };
  const kindGuard = (req, res, next) => {
    if (!KINDS[req.params.kind]) return res.status(404).json({ error: '不支援的匯入類型' });
    // 已用／結餘會改動假期餘額，只有人資與管理員能匯入（比照手動調整）
    if (['balance', 'training', 'bonus'].includes(req.params.kind) && !salaryRoles.includes(req.user.role)) return res.status(403).json({ error: '權限不足' });
    next();
  };

  api.get('/imports/:kind/template', requireRole(...staffRoles), kindGuard, (req, res) => {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-import-template.xlsx"`);
    res.send(buildGenericTemplate(req.params.kind));
  });
  api.post('/imports/:kind', requireRole(...staffRoles), companyWide(pool), kindGuard, (req, res, next) => {
    upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
  }, async (req, res) => {
    try {
      if (!req.file) throw new ImportError(400, '請選擇要匯入的檔案');
      const dryRun = !(req.body.dryRun === '0' || req.body.dryRun === 'false');
      res.json(await runGenericImport(pool, req.params.kind, req.file.buffer, {
        dryRun, fileName: Buffer.from(req.file.originalname, 'latin1').toString('utf8'), actor: req.user.username, role: req.user.role,
        mapping: json(req.body.mapping, undefined), aliases: json(req.body.aliases, []), balanceMode: req.body.balanceMode,
        createCourses: req.body.createCourses === '1' || req.body.createCourses === 'true', sheetId: req.body.sheetId,
      }, deps));
    } catch (e) { fail(res, e, '匯入失敗'); }
  });

  const guard = [requireRole(...staffRoles), companyWide(pool)];
  api.get('/import-batches', ...guard, async (req, res) => { try { res.json(await listBatches(pool, req.query)); } catch (e) { fail(res, e, '讀取匯入紀錄失敗'); } });
  api.get('/import-batches/:id', ...guard, async (req, res) => { try { res.json(await getBatch(pool, req.params.id)); } catch (e) { fail(res, e, '讀取匯入紀錄失敗'); } });
  api.post('/import-batches/:id/revert', requireRole(...salaryRoles), companyWide(pool), async (req, res) => {
    try { res.json({ message: '已處理整批還原', ...(await revertBatch(pool, req.params.id, req.user, deps)) }); } catch (e) { fail(res, e, '整批還原失敗'); }
  });
}
