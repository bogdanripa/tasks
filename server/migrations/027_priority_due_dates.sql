-- How urgent an item is, and the day it's due (a plain date: the same day for everyone, whatever their time zone).
alter table items add column priority text check (priority in ('urgent', 'high', 'medium', 'low'));
alter table items add column due_on date;

drop view item_view;
create view item_view as
select i.*,
       p.key as project_key,
       p.org_id,
       o.slug as org_slug,
       o.slug || '/' || p.key || '-' || i.number as ref,
       (i.status = p.columns[array_length(p.columns, 1)]) as done,
       a.name as assignee_name,
       a.kind as assignee_kind
from items i
join projects p on p.id = i.project_id
join orgs o on o.id = p.org_id
left join accounts a on a.id = i.assignee_id;
