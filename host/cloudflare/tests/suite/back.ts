import { place } from '../../place.ts'
import Stand from '../../sqlite.ts'

/** Tests take back what they did with a savepoint, which cannot be made by hand there. Here every row is remembered instead, and put back. */
type Table = { name: string; columns: string; rows: any[][] }
const points: { name: string; tables: Table[] }[] = [], ask = (sql: string, ...values: any[]) => place.storage.sql.exec(sql, ...values), exec = Stand.prototype.exec
function remember(): Table[] {
  const all = ask(`select name, sql from sqlite_master where type = 'table' and name not glob '_cf_*'`).toArray() as { name: string; sql: string | null }[], words = all.filter(t => /^create virtual/i.test(t.sql ?? '')).map(t => t.name)
  // The word index fills itself. What the triggers write comes last, or it would hold what is put back here.
  return all.filter(t => !words.some(w => t.name === w || t.name.startsWith(`${w}_`))).sort((a, b) => Number(/^s(ync|qlite)_/.test(a.name)) - Number(/^s(ync|qlite)_/.test(b.name)))
    .map(({ name, sql }) => { const cursor = ask(name === 'sqlite_sequence' || /without rowid/i.test(sql ?? '') ? `select * from ${name}` : `select rowid "_n", * from "${name}"`), rows = [...cursor.raw()]; return { name, columns: cursor.columnNames.map((c: string) => (c === '_n' ? 'rowid' : `"${c}"`)).join(', '), rows } })
}
function putBack(tables: Table[]) {
  place.storage.transactionSync(() => {
    ask('pragma defer_foreign_keys = on')
    for (const t of tables) ask(`delete from "${t.name}"`)
    for (const t of tables) {
      ask(`delete from "${t.name}"`)
      for (const r of t.rows) ask(`insert into "${t.name}" (${t.columns}) values (${r.map(() => '?').join(', ')})`, ...r)
    }
  })
}
Stand.prototype.exec = function (this: Stand, sql: string) {
  if (!/^\s*(savepoint|rollback to|release) /i.test(sql)) return exec.call(this, sql)
  for (const [, what, name] of sql.matchAll(/(savepoint|rollback to|release) (\w+)/g)) {
    // One inside another can have the same name, and then the last one is meant.
    if (what === 'savepoint') { points.push({ name, tables: remember() }); continue }
    const at = points.findLastIndex(p => p.name === name)
    if (what === 'rollback to') putBack(points[at].tables); else points.length = at
  }
  // Forgets every answer that is kept.
  return exec.call(this, 'select 1')
}
