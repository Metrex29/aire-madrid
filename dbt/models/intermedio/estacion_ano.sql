-- Media anual por estación y contaminante, con los días válidos que la sostienen.
select
    estacion,
    contaminante,
    year(dia) as ano,
    count(*) as dias,
    avg(media) as media
from {{ ref('dia_estacion') }}
group by all
