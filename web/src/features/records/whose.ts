/** The same as a filter, to save it as a list. "Mine and unassigned" is two of them, so it only works by itself. */
export const whoseFilter = (field: string, who: string | undefined) => (!who || who === 'both' ? [] : who === 'none' ? [{ field, op: 'is_empty' as const, value: undefined }] : [{ field, op: 'includes_any' as const, value: [who] }])
