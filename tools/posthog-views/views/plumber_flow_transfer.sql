-- A row's current state is its row with the latest day, then the latest updated_at.
-- IMPORTANT: argMax skips NULL values, so it would keep a value the latest row cleared. LIMIT 1 BY keeps the whole row.
SELECT
    transfer_id,
    flow_id,
    old_owner_user_id,
    new_owner_user_id,
    status,
    created_at,
    updated_at
FROM amazons3.plumber_prod_silver.flow_transfer
ORDER BY transfer_id, day DESC, updated_at DESC
LIMIT 1 BY transfer_id
