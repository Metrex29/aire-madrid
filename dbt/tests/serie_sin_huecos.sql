-- La serie anual no se salta ningún año entre el primero y el último.
select contaminante, count(*) as anos, max(ano) - min(ano) + 1 as esperados
from {{ ref('tendencia_anual') }}
group by contaminante
having count(*) <> max(ano) - min(ano) + 1
