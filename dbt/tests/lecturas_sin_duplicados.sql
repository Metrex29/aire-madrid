-- Una sola lectura por estación, contaminante y hora.
select estacion, magnitud, ts, count(*) as n
from {{ ref('stg_lecturas') }}
group by all
having count(*) > 1
