-- Primer año en que al menos 3 estaciones tienen datos suficientes de cada contaminante.
select contaminante, min(ano) as desde
from (
    select contaminante, ano
    from {{ ref('estacion_ano') }}
    where dias >= {{ var('min_dias_ano') }}
    group by contaminante, ano
    having count(*) >= {{ var('min_estaciones') }}
)
group by contaminante
