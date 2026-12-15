-- Estaciones con datos suficientes todos los años del periodo: lo único comparable entre años.
select
    e.contaminante,
    e.estacion,
    p.desde,
    u.hasta
from {{ ref('estacion_ano') }} as e
join {{ ref('primer_ano') }} as p using (contaminante)
cross join {{ ref('periodo') }} as u
where e.dias >= {{ var('min_dias_ano') }}
  and e.ano between p.desde and u.hasta
group by all
having count(*) = u.hasta - p.desde + 1
