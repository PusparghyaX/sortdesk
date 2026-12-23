-- Parcels the plan expects to arrive in each hour, the same forecast the labor plan was made from.
select forecast_hour, parcels
from ops.volume_forecast
