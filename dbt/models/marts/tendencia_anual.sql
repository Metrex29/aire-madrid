-- Media anual de la cohorte de estaciones. Es la serie que se publica en la web.
select
    c.contaminante,
    e.ano,
    round(avg(e.media), 1) as media,
    count(*) as estaciones
from {{ ref('estacion_ano') }} as e
join {{ ref('cohorte_estaciones') }} as c
  on c.contaminante = e.contaminante
 and c.estacion = e.estacion
 and e.ano between c.desde and c.hasta
where e.dias >= {{ var('min_dias_ano') }}
group by c.contaminante, e.ano
