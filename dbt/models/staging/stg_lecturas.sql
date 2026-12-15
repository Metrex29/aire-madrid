-- Una fila por estación, contaminante y hora, con el nombre del contaminante.
select
    h.estacion,
    h.magnitud,
    m.nombre as contaminante,
    h.ts,
    h.valor
from {{ source('silver', 'historico') }} as h
left join {{ ref('magnitudes') }} as m on m.id = h.magnitud
