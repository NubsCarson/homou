/** Where a person is, as SQL: `p` is workflow_people and `r` their run, left joined on `r.id = p.run_id`. It is never stored. `waiting`: nothing has reached them yet. */
export const PERSON_STATUS = `case when p.run_id is null then case when p.left_out is not null then 'stopped' when p.paused_at is not null then 'paused' else 'waiting' end
  when r.status in ('active', 'waiting') then case when p.paused_at is not null then 'paused' when r.turn_at is not null and (p.last_email_at is null or p.last_email_at < r.created_at) then 'waiting' else 'active' end
  when r.status = 'failed' then 'failed' when r.status = 'completed' then coalesce(r.outcome, 'done') else coalesce(r.outcome, 'stopped') end`
/** They started, and an email, a text or anything after that has reached them, now or the time before. Whoever stands in line for an email after a text, or goes through it again, was reached. */
export const REACHED = `(p.started_at is not null and (${PERSON_STATUS} <> 'waiting' or p.first_email_at is not null or p.first_answer_at is not null
  or exists (select 1 from messages t where t.contact_id = p.contact_id and +t.workflow_id = p.workflow_id and t.channel = 'sms' and t.direction = 'out' and t.status in ('sent', 'delivered') and t.created_at >= p.started_at)))`
