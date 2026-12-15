-- Media diaria por estación y contaminante, solo días con horas suficientes.
select
    estacion,
    contaminante,
    cast(ts as date) as dia,
    avg(valor) as media
from {{ ref('stg_lecturas') }}
where contaminante in ('NO2', 'PM10', 'PM2.5', 'O3')
group by all
having count(*) >= {{ var('min_horas_dia') }}
