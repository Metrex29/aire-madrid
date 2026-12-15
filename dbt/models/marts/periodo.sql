-- Último año completo del histórico: si los datos no llegan al 31 de diciembre, es el anterior.
select
    case
        when (month(max(ts)), day(max(ts))) >= (12, 31) then year(max(ts))
        else year(max(ts)) - 1
    end as hasta
from {{ ref('stg_lecturas') }}
