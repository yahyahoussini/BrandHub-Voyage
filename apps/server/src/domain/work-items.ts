// "À traiter": the list of things a person must act on. Any module may raise one; the dashboard shows them.
import type { Db } from '../core/db';

export interface WorkItemInput {
  /** Stable kind, e.g. 'cheque_bounced', 'option_expiring', 'passport_expiring', 'rooming_changed'. */
  kind: string;
  title: string;
  detail?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  branch_id?: string | null;
  due_at?: Date | string | null;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  assigned_to?: string | null;
  created_by?: string | null;
}

/**
 * Raise a work item unless the same one (same kind and same record) is already open.
 * Returns the id of the open item either way, so raising twice is harmless.
 */
export async function raiseWorkItem(db: Db, input: WorkItemInput): Promise<string> {
  if (input.entity_id) {
    const open = await db.maybeOne<{ id: string }>(`SELECT id FROM work_item WHERE kind = $1 AND entity_id = $2 AND status = 'open' LIMIT 1`, [input.kind, input.entity_id]);
    if (open) return open.id;
  }
  const row = await db.insert('work_item', {
    kind: input.kind,
    title: input.title,
    detail: input.detail ?? null,
    entity_type: input.entity_type ?? null,
    entity_id: input.entity_id ?? null,
    branch_id: input.branch_id ?? null,
    due_at: input.due_at ?? null,
    priority: input.priority ?? 'normal',
    assigned_to: input.assigned_to ?? null,
    created_by: input.created_by ?? null,
  });
  return row.id as string;
}

/** Close the open items of one kind about one record, when what they asked for has happened. */
export async function resolveWorkItems(db: Db, kind: string, entityId: string, doneBy: string | null = null): Promise<void> {
  await db.exec(`UPDATE work_item SET status = 'done', done_by = $3, done_at = now() WHERE kind = $1 AND entity_id = $2 AND status = 'open'`, [kind, entityId, doneBy]);
}
