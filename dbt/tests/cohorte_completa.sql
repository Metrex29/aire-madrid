-- Cada contaminante tiene al menos tantas estaciones en la cohorte como el mínimo exigido.
select contaminante, count(*) as estaciones
from {{ ref('cohorte_estaciones') }}
group by contaminante
having count(*) < {{ var('min_estaciones') }}
