// Audit log: who did what to which record. Rows are only ever inserted (never edited).
import { db } from '../db/index.js';
import { newId } from '../util.js';

export async function audit(req, action, target = {}, details = null) {
  const actor = req?.user || null;
  try {
    await db().insert('auditLogs', {
      _id: newId(),
      actorId: actor?._id || null,
      actorName: actor?.name || target.actorName || 'system',
      actorRole: actor?.role || null,
      action,
      targetType: target.type || null,
      targetId: target.id || null,
      targetName: target.name || null,
      details: details && Object.keys(details).length ? details : null,
      ip: req?.ip ? String(req.ip).slice(0, 64) : null,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    // Auditing must never break the action itself; the failure is logged for operators.
    console.error(`[audit] could not record ${action}: ${err.message}`);
  }
}
