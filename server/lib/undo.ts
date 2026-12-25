/** Undo has to mean it never happened, so automations only hear about a change made by hand once it has stood this long. */
export const undoWindow = { ms: Number(process.env.CRM_UNDO_MS ?? 6_000) }
