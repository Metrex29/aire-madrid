-- Ninguna lectura negativa ni absurdamente alta (el máximo plausible por hora es de unos 1000).
select *
from {{ ref('stg_lecturas') }}
where valor < 0 or valor > 5000
