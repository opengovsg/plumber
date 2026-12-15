-- A row's current state is its row with the latest day, then the latest updated_at.
-- IMPORTANT: argMax skips NULL values, so it would keep a value the latest row cleared. LIMIT 1 BY keeps the whole row.
SELECT
    access_id,
    user_id,
    flow_id,
    role,
    created_at,
    updated_at,
    deleted_at
FROM amazons3.plumber_prod_silver.flow_access
ORDER BY access_id, day DESC, updated_at DESC
LIMIT 1 BY access_id
